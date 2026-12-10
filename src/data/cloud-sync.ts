// Keeps the encrypted cloud copy up to date: debounced, serialized, skips unchanged data, never uploads an
// empty database over a possibly good backup. See ADR-0005.
import { BACKUP_APP, BACKUP_FORMAT_VERSION, parseBackup, type BackupFile } from './backup';
import { CloudError, type CloudClient, type CloudCreds } from './cloud';
import { decryptText, encryptText } from './crypto';
import type { Snapshot } from './database';
import { SCHEMA_VERSION } from './schema';

export interface SyncStatus {
  /** When the last successful upload happened (ISO). */
  lastOkAt?: string;
  /** Message of the last failed attempt (a real failure, not just being offline); cleared by the next success. */
  error?: string;
  /** Changes are saved on the phone and waiting for a connection. */
  pending?: boolean;
  /** View-only devices: when the data being shown was uploaded by the phone. */
  dataAt?: string;
}

export interface SyncDeps {
  client: CloudClient;
  getCreds(): CloudCreds | undefined;
  saveCreds(c: CloudCreds): void;
  snapshot(): Promise<Snapshot>;
  loadStatus(): SyncStatus;
  saveStatus(s: SyncStatus): void;
  now?: () => Date;
  /** Injected for tests. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  encrypt?: (plain: string, passphrase: string) => Promise<string>;
  onChange?: () => void;
}

export const DEBOUNCE_MS = 5000;

const hasData = (s: Snapshot) => (s['accounts']?.length ?? 0) > 0 || (s['movements']?.length ?? 0) > 0;
const digestOf = (s: Snapshot) => JSON.stringify({ ...s, meta: undefined });

export function buildPayload(snapshot: Snapshot, now: Date): string {
  const file: BackupFile = { app: BACKUP_APP, formatVersion: BACKUP_FORMAT_VERSION, schemaVersion: SCHEMA_VERSION, exportedAt: now.toISOString(), data: snapshot };
  return JSON.stringify(file);
}

export class CloudSync {
  private timer: unknown;
  private chain: Promise<unknown> = Promise.resolve();
  private lastDigest: string | undefined;
  constructor(private readonly d: SyncDeps) {}

  private now = () => (this.d.now ?? (() => new Date()))();

  status(): SyncStatus {
    return this.d.loadStatus();
  }

  /** Call after any data change. Cheap when nothing is configured. */
  schedule(): void {
    const creds = this.d.getCreds();
    if (!creds || creds.readOnly) return;
    const clear = this.d.clearTimer ?? ((t) => clearTimeout(t as number));
    const set = this.d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    if (this.timer !== undefined) clear(this.timer);
    this.timer = set(() => { this.timer = undefined; void this.flush(); }, DEBOUNCE_MS);
  }

  /** Uploads now (unless unchanged). Resolves true when the cloud is up to date. */
  flush(force = false): Promise<boolean> {
    const run = this.chain.then(() => this.upload(force));
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** View-only devices: brings the phone's latest copy. `apply` runs only when it differs from what is shown (or when forced).
   *  Resolves 'updated', 'same' or 'failed'. */
  pull(apply: (file: BackupFile) => Promise<void>, force = false): Promise<'updated' | 'same' | 'failed'> {
    const run = this.chain.then(async (): Promise<'updated' | 'same' | 'failed'> => {
      const creds = this.d.getCreds();
      if (!creds?.readOnly) return 'failed';
      try {
        const session = await this.d.client.fresh(creds.session);
        // Refresh tokens rotate: the new one has to be kept or the next refresh is rejected.
        if (session !== creds.session) this.d.saveCreds({ ...creds, session });
        const remote = await fetchCloudBackup(this.d.client, { ...creds, session });
        if (!remote) throw new CloudError('server', 'Todavía no hay respaldo en la nube');
        const changed = force || remote.updatedAt !== this.d.loadStatus().dataAt;
        if (changed) await apply(remote.file);
        this.d.saveStatus({ dataAt: remote.updatedAt });
        this.d.onChange?.();
        return changed ? 'updated' : 'same';
      } catch (e) {
        const message = e instanceof CloudError ? e.message : 'No se pudo leer el respaldo';
        this.d.saveStatus({ ...this.d.loadStatus(), error: message });
        this.d.onChange?.();
        return 'failed';
      }
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** Forget what was uploaded, so the next flush uploads even identical data (after connecting a device). */
  reset(): void {
    this.lastDigest = undefined;
  }

  private async upload(force: boolean): Promise<boolean> {
    const creds = this.d.getCreds();
    if (!creds || creds.readOnly) return false; // a view-only device must never write the cloud copy
    const snap = await this.d.snapshot();
    if (!hasData(snap)) return false;
    const digest = digestOf(snap);
    if (!force && digest === this.lastDigest) return true;
    try {
      const session = await this.d.client.fresh(creds.session);
      if (session !== creds.session) this.d.saveCreds({ ...creds, session });
      const payload = await (this.d.encrypt ?? encryptText)(buildPayload(snap, this.now()), creds.passphrase);
      await this.d.client.upload(session, payload);
      this.lastDigest = digest;
      this.d.saveStatus({ lastOkAt: this.now().toISOString() });
    } catch (e) {
      // Being offline is normal for this app: no alarm, just wait for the connection to come back.
      const offline = e instanceof CloudError && e.code === 'network';
      const { error: _old, pending: _p, ...rest } = this.d.loadStatus();
      this.d.saveStatus(offline ? { ...rest, pending: true } : { ...rest, error: e instanceof CloudError ? e.message : 'No se pudo subir el respaldo' });
      this.d.onChange?.();
      return false;
    }
    this.d.onChange?.();
    return true;
  }
}

/** Forgotten passphrase (ADR-0005 addendum): the cloud copy can never be opened again, so the user may replace it, but only from a phone that really
 *  holds data: replacing it from an empty install would leave nothing readable anywhere. */
export function canReplaceUnreadableBackup(local: { movements: number }): boolean {
  return local.movements > 0;
}

export interface Fetched {
  file: BackupFile;
  updatedAt: string;
}

/** Downloads and decrypts the cloud backup. Null when there is none yet. Throws CryptoError on a wrong passphrase. */
export async function fetchCloudBackup(client: CloudClient, creds: CloudCreds): Promise<Fetched | null> {
  const session = await client.fresh(creds.session);
  const remote = await client.download(session);
  if (!remote) return null;
  const file = parseBackup(await decryptText(remote.payload, creds.passphrase));
  return { file, updatedAt: remote.updatedAt };
}
