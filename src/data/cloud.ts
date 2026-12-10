// Minimal Supabase client over fetch (no dependency): password sign-in, token refresh and the single encrypted
// backup row. See ADR-0005. Credentials live in localStorage, never in IndexedDB, so they cannot be exported.

export type CloudErrorCode = 'network' | 'auth' | 'server';

export class CloudError extends Error {
  constructor(
    readonly code: CloudErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CloudError';
  }
}

export interface CloudSession {
  userId: string;
  accessToken: string;
  refreshToken: string;
  /** Epoch ms. */
  expiresAt: number;
}

export interface CloudCreds {
  email: string;
  session: CloudSession;
  /** Encryption passphrase, kept on this device so uploads need no prompt. */
  passphrase: string;
  /** View-only device: it downloads the cloud copy and never uploads. */
  readOnly?: boolean;
}

export interface RemoteBackup {
  payload: string;
  updatedAt: string;
}

export interface CloudConfig {
  url: string;
  key: string;
  fetchFn?: typeof fetch;
  now?: () => number;
}

const TABLE = 'lumet_backups';
const REFRESH_MARGIN_MS = 60_000;
/** A request that hangs (weak signal) must not block the upload queue forever. */
const TIMEOUT_MS = 20_000;

export class CloudClient {
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  constructor(private readonly cfg: CloudConfig) {
    this.fetchFn = cfg.fetchFn ?? ((...a) => fetch(...a));
    this.now = cfg.now ?? Date.now;
  }

  private async call(path: string, init: RequestInit & { token?: string }): Promise<Response> {
    const { token, ...rest } = init;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      return await this.fetchFn(`${this.cfg.url}${path}`, {
        ...rest,
        signal: ctl.signal,
        headers: { apikey: this.cfg.key, 'Content-Type': 'application/json', Authorization: `Bearer ${token ?? this.cfg.key}`, ...(rest.headers as Record<string, string> | undefined) },
      });
    } catch {
      throw new CloudError('network', 'Sin conexión con la nube');
    } finally {
      clearTimeout(timer);
    }
  }

  private toSession(body: any): CloudSession {
    if (!body?.access_token || !body?.refresh_token || !body?.user?.id) throw new CloudError('server', 'Respuesta inesperada de la nube');
    return { userId: body.user.id, accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: this.now() + Number(body.expires_in ?? 3600) * 1000 };
  }

  async signIn(email: string, password: string): Promise<CloudSession> {
    const res = await this.call('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) });
    if (res.status === 400 || res.status === 401 || res.status === 422) throw new CloudError('auth', 'Correo o contraseña incorrectos');
    if (!res.ok) throw new CloudError('server', `La nube respondió ${res.status}`);
    return this.toSession(await res.json());
  }

  async refresh(session: CloudSession): Promise<CloudSession> {
    const res = await this.call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: session.refreshToken }) });
    if (res.status === 400 || res.status === 401) throw new CloudError('auth', 'La sesión de la nube venció; vuelve a conectarte');
    if (!res.ok) throw new CloudError('server', `La nube respondió ${res.status}`);
    return this.toSession(await res.json());
  }

  /** Returns a session valid for the next minute, refreshing (and returning the rotated tokens) when needed. */
  async fresh(session: CloudSession): Promise<CloudSession> {
    return session.expiresAt - REFRESH_MARGIN_MS > this.now() ? session : this.refresh(session);
  }

  async upload(session: CloudSession, payload: string): Promise<void> {
    const res = await this.call(`/rest/v1/${TABLE}?on_conflict=user_id`, {
      method: 'POST',
      token: session.accessToken,
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: session.userId, payload, version: 1, updated_at: new Date(this.now()).toISOString() }),
    });
    if (res.status === 401 || res.status === 403) throw new CloudError('auth', 'La nube rechazó la sesión; vuelve a conectarte');
    if (!res.ok) throw new CloudError('server', `No se pudo subir el respaldo (${res.status})`);
  }

  async download(session: CloudSession): Promise<RemoteBackup | null> {
    const res = await this.call(`/rest/v1/${TABLE}?select=payload,updated_at&limit=1`, { method: 'GET', token: session.accessToken });
    if (res.status === 401 || res.status === 403) throw new CloudError('auth', 'La nube rechazó la sesión; vuelve a conectarte');
    if (!res.ok) throw new CloudError('server', `No se pudo leer el respaldo (${res.status})`);
    const rows = (await res.json()) as { payload: string; updated_at: string }[];
    return rows[0] ? { payload: rows[0].payload, updatedAt: rows[0].updated_at } : null;
  }
}

const STORE_KEY = 'lumet.cloud';

export function loadCreds(storage: Pick<Storage, 'getItem'> = localStorage): CloudCreds | undefined {
  try {
    const raw = storage.getItem(STORE_KEY);
    const v = raw ? (JSON.parse(raw) as CloudCreds) : undefined;
    return v?.email && v.session?.refreshToken && v.passphrase ? v : undefined;
  } catch {
    return undefined;
  }
}

export function saveCreds(c: CloudCreds, storage: Pick<Storage, 'setItem'> = localStorage): void {
  storage.setItem(STORE_KEY, JSON.stringify(c));
}

export function clearCreds(storage: Pick<Storage, 'removeItem'> = localStorage): void {
  try {
    storage.removeItem(STORE_KEY);
  } catch {
    /* nothing to clear */
  }
}
