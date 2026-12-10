import { BackupError, restoreBackup } from '../../data/backup';
import { CloudError, clearCreds, loadCreds, saveCreds, type CloudCreds } from '../../data/cloud';
import { canReplaceUnreadableBackup, fetchCloudBackup } from '../../data/cloud-sync';
import { CryptoError } from '../../data/crypto';
import type { AppContext } from '../context';
import { h } from '../dom';
import { confirmSheet, showSheet, toast } from '../sheet';

const fmt = (iso: string) => new Date(iso).toLocaleString('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const count = (c: { movements?: unknown[] } | undefined) => c?.movements?.length ?? 0;

const AFTER_CONNECT = 'lumet.after-connect';

/** The message the connect panel left for the freshly started app, once. */
export function takeConnectNotice(): { message: string; kind: 'ok' | 'error' } | undefined {
  try {
    const raw = sessionStorage.getItem(AFTER_CONNECT);
    sessionStorage.removeItem(AFTER_CONNECT);
    return raw ? (JSON.parse(raw) as { message: string; kind: 'ok' | 'error' }) : undefined;
  } catch {
    return undefined;
  }
}

/** Connect this device to the cloud backup: sign in, then decide, explicitly, which side wins when both have data. */
export function openCloudSheet(ctx: AppContext): void {
  const email = h('input', { type: 'email', autocomplete: 'username', placeholder: 'Correo', 'aria-label': 'Correo', autocapitalize: 'off' });
  const password = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Contraseña', 'aria-label': 'Contraseña' });
  const phrase = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Frase de cifrado', 'aria-label': 'Frase de cifrado' });
  const phrase2 = h('input', { type: 'password', autocomplete: 'off', placeholder: 'Repite la frase', 'aria-label': 'Repite la frase' });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const go = h('button', { type: 'submit', class: 'btn primary' }, 'Conectar');
  // Records are made on the phone: a computer (mouse or trackpad) can only ever connect to look.
  const computer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const view = h('button', { type: 'button', class: computer ? 'btn primary' : 'btn plain' }, 'Conectar solo para consultar');

  view.onclick = () => void connectViewOnly();
  // Removing the filled-in sign-in form from the page after connecting freezes the browser (reproduced 2026-11-27: the
  // panel stayed open or the tab died, and a manual restart fixed it). So the form is never removed: the app restarts.
  const finish = (message: string, kind: 'ok' | 'error' = 'ok') => {
    try { sessionStorage.setItem(AFTER_CONNECT, JSON.stringify({ message, kind })); } catch { /* the message is only informative */ }
    location.reload();
  };

  showSheet('Respaldo en la nube', () => [
    h('p', { class: 'sheet-text' }, computer
      ? 'En una computadora Lumet solo consulta: muestra lo que sube tu teléfono y nunca cambia la nube.'
      : 'Tus datos se cifran en este teléfono antes de subirse: la nube solo guarda texto ilegible.'),
    computer ? null : h('p', { class: 'sheet-text small' }, 'Si pierdes la frase de cifrado, el respaldo no se puede recuperar. Anótala en tu gestor de contraseñas.'),
    // Pressing Enter does what the main button says.
    h('form', { class: 'quick', novalidate: true, onsubmit: (e) => { e.preventDefault(); void (computer ? connectViewOnly() : connect()); } },
      email, password, phrase, computer ? null : phrase2, error, computer ? null : go, view),
    computer ? null : h('p', { class: 'sheet-text small' }, 'Solo para consultar: para un equipo donde no registras. Muestra lo que subió tu teléfono, nunca cambia la nube y no pide repetir la frase.'),
  ].filter((n) => n !== null), { tall: true });

  async function connectViewOnly(): Promise<void> {
    error.textContent = '';
    if (!email.value.trim() || !password.value || !phrase.value) { error.textContent = 'Escribe tu correo, tu contraseña y la frase'; return; }
    view.disabled = true; go.disabled = true; view.textContent = 'Conectando…';
    const reset = () => { view.disabled = false; go.disabled = false; view.textContent = 'Conectar solo para consultar'; };
    try {
      const session = await ctx.cloudClient.signIn(email.value.trim(), password.value);
      const creds: CloudCreds = { email: email.value.trim(), session, passphrase: phrase.value, readOnly: true };
      const remote = await fetchCloudBackup(ctx.cloudClient, creds);
      if (!remote) { error.textContent = 'Todavía no hay respaldo en la nube. Actívalo primero en el teléfono.'; reset(); return; }
      const local = ctx.data.movements.length;
      if (local > 0) {
        const ok = await confirmSheet({
          title: 'Mostrar los datos de la nube',
          message: `Lo que hay en este equipo (${local} movimientos) se reemplaza por el respaldo del ${fmt(remote.updatedAt)} y aquí ya no se podrá registrar nada. La nube no cambia. No lo uses en el teléfono con el que registras.`,
          confirmLabel: 'Mostrar los de la nube',
          destructive: true,
        });
        if (!ok) { reset(); return; }
      }
      saveCreds(creds); // saved first: from here on this device can only read the cloud
      await ctx.cloud.pull((file) => restoreBackup(ctx.db, file), true);
      finish('Modo consulta activo');
    } catch (e) {
      error.textContent = e instanceof CryptoError && e.code === 'bad-passphrase'
        ? 'La frase no abre el respaldo. Revisa que sea la del teléfono.'
        : e instanceof CloudError || e instanceof CryptoError || e instanceof BackupError ? e.message : 'No se pudo conectar';
      reset();
    }
  }

  async function connect(): Promise<void> {
    error.textContent = '';
    if (!email.value.trim() || !password.value) { error.textContent = 'Escribe tu correo y tu contraseña'; return; }
    if (phrase.value.length < 8) { error.textContent = 'La frase debe tener al menos 8 caracteres'; return; }
    if (phrase.value !== phrase2.value) { error.textContent = 'Las dos frases no coinciden'; return; }
    go.disabled = true; go.textContent = 'Conectando…';
    try {
      go.textContent = 'Iniciando sesión…';
      const session = await ctx.cloudClient.signIn(email.value.trim(), password.value);
      const creds: CloudCreds = { email: email.value.trim(), session, passphrase: phrase.value };
      go.textContent = 'Buscando respaldo…';
      let remote: Awaited<ReturnType<typeof fetchCloudBackup>> = null;
      try {
        remote = await fetchCloudBackup(ctx.cloudClient, creds); // wrong passphrase on an existing backup throws here
      } catch (e) {
        if (e instanceof CryptoError && e.code === 'bad-passphrase') {
          // Wrong phrase on an existing backup: either a typo or a forgotten phrase. A typo is retried by the user; a forgotten phrase must have a way out.
          const movements = ctx.data.movements.length;
          if (!canReplaceUnreadableBackup({ movements })) {
            error.textContent = 'Ya existe un respaldo con otra frase. Escribe la frase original. Si la olvidaste, primero importa tu archivo de respaldo (JSON) en este teléfono; con tus datos aquí podrás reemplazar la nube.';
            go.disabled = false; go.textContent = 'Conectar';
            return;
          }
          const replaceForgotten = await confirmSheet({
            title: '¿Olvidaste la frase de cifrado?',
            message: `El respaldo de la nube no se abre con esa frase. Puedes reemplazarlo con los datos de este teléfono (${movements} movimientos), cifrados con la frase nueva. El respaldo anterior se pierde para siempre: hazlo solo si ya comparaste que lo de aquí está completo.`,
            confirmLabel: 'Reemplazar la nube',
            destructive: true,
          });
          if (!replaceForgotten) { go.disabled = false; go.textContent = 'Conectar'; return; }
        } else {
          if (!(e instanceof BackupError)) throw e;
          // Decrypts but is not a usable Lumet backup: never block the user on it, offer to replace it.
          const replace = await confirmSheet({
            title: 'El respaldo de la nube no se puede leer',
            message: `${e.message}. ¿Reemplazarlo con los datos de este teléfono?`,
            confirmLabel: 'Reemplazar la nube',
            destructive: true,
          });
          if (!replace) { go.disabled = false; go.textContent = 'Conectar'; return; }
        }
      }
      const local = ctx.data.movements.length;
      if (remote) {
        const useCloud = await confirmSheet({
          title: 'Ya hay un respaldo en la nube',
          message: `Respaldo del ${fmt(remote.updatedAt)} con ${count(remote.file.data as never)} movimientos. Este teléfono tiene ${local}. ¿Restaurar el de la nube? Reemplaza lo que hay aquí.`,
          confirmLabel: 'Restaurar el de la nube',
          destructive: true,
        });
        if (useCloud) {
          await restoreBackup(ctx.db, remote.file);
          saveCreds(creds);
          finish('Datos restaurados desde la nube');
          return;
        }
        const overwrite = await confirmSheet({
          title: 'Reemplazar la nube',
          message: 'Entonces la nube se reemplazará con los datos de este teléfono. El respaldo anterior se pierde.',
          confirmLabel: 'Reemplazar la nube',
          destructive: true,
        });
        if (!overwrite) { go.disabled = false; go.textContent = 'Conectar'; return; }
      }
      saveCreds(creds);
      ctx.cloud.reset();
      go.textContent = 'Subiendo respaldo…';
      const ok = await ctx.cloud.flush(true);
      finish(ok ? 'Respaldo en la nube activo' : 'Conectado, pero la primera subida falló. Revisa Ajustes', ok ? 'ok' : 'error');
    } catch (e) {
      error.textContent = e instanceof CryptoError && e.code === 'bad-passphrase'
        ? 'Ya existe un respaldo con otra frase. Escribe la frase original.'
        : e instanceof CloudError || e instanceof CryptoError || e instanceof BackupError ? e.message : `No se pudo conectar (${e instanceof Error ? `${e.name}: ${e.message}` : String(e)})`;
      go.disabled = false; go.textContent = 'Conectar';
    }
  }
  requestAnimationFrame(() => email.focus());
}

export async function disconnectCloud(ctx: AppContext): Promise<void> {
  const readOnly = loadCreds()?.readOnly === true;
  const ok = await confirmSheet({
    title: readOnly ? 'Salir del modo consulta' : 'Desactivar respaldo en la nube',
    message: readOnly
      ? 'Este equipo deja de actualizarse. Lo que se ve aquí se queda; la nube y tu teléfono no cambian.'
      : 'Dejará de subir copias. Lo que ya está en la nube se queda ahí; tus datos de este teléfono no cambian.',
    confirmLabel: 'Desactivar',
    destructive: true,
  });
  if (!ok) return;
  clearCreds();
  await ctx.reload();
  toast(readOnly ? 'Modo consulta desactivado' : 'Respaldo en la nube desactivado');
}

export async function restoreFromCloud(ctx: AppContext, creds: CloudCreds): Promise<void> {
  try {
    const remote = await fetchCloudBackup(ctx.cloudClient, creds);
    if (!remote) { toast('Todavía no hay respaldo en la nube'); return; }
    const ok = await confirmSheet({
      title: 'Restaurar desde la nube',
      message: `Respaldo del ${fmt(remote.updatedAt)}. Reemplaza TODO lo que hay en este teléfono.`,
      confirmLabel: 'Restaurar',
      destructive: true,
    });
    if (!ok) return;
    await restoreBackup(ctx.db, remote.file);
    await ctx.reload();
    toast('Datos restaurados');
  } catch (e) {
    toast(e instanceof CloudError || e instanceof CryptoError ? e.message : 'No se pudo restaurar', 'error');
  }
}

/** View-only devices: fetch the phone's latest copy now. */
export async function refreshView(ctx: AppContext, announce: boolean): Promise<void> {
  const result = await ctx.cloud.pull((file) => restoreBackup(ctx.db, file));
  if (result === 'updated') await ctx.reload();
  if (announce) toast(result === 'updated' ? 'Datos actualizados' : result === 'same' ? 'Ya estás al día' : (ctx.cloud.status().error ?? 'No se pudo actualizar'), result === 'failed' ? 'error' : 'ok');
}

export { fmt as formatCloudDate };
