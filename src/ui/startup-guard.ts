/** Safety net for app startup: a blank screen with no explanation is the worst failure mode, so a crash or a hang is surfaced. */

export const STARTUP_TIMEOUT_MS = 8000;

/** One readable line for the recovery screen. Technical on purpose: it is what is needed to diagnose the problem. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`.slice(0, 300);
  if (typeof error === 'string') return error.slice(0, 300);
  try {
    return JSON.stringify(error)?.slice(0, 300) ?? 'Error desconocido';
  } catch {
    return 'Error desconocido';
  }
}

/**
 * Runs `start`. If it rejects, or has not finished after `timeoutMs`, calls `onFail` once with a reason.
 * A slow start that finishes later is not cancelled: the app then draws over the recovery screen by itself.
 */
export function guardStartup(
  start: () => Promise<void>,
  onFail: (reason: string) => void,
  timeoutMs: number = STARTUP_TIMEOUT_MS,
): void {
  let settled = false;
  let reported = false;
  const report = (reason: string): void => {
    if (reported) return;
    reported = true;
    onFail(reason);
  };
  const timer = setTimeout(() => {
    if (!settled) report(`La base de datos del teléfono no respondió en ${Math.round(timeoutMs / 1000)} segundos.`);
  }, timeoutMs);
  start().then(
    () => {
      settled = true;
      clearTimeout(timer);
    },
    (error: unknown) => {
      settled = true;
      clearTimeout(timer);
      report(describeError(error));
    },
  );
}
