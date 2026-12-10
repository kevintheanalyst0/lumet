import { h } from './dom';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
}

/**
 * Generic bottom sheet. `build` receives `close` and returns the body. Tapping outside closes it.
 * Sheets can stack (a confirmation on top of a form).
 */
export function showSheet(title: string, build: (close: () => void) => Node[], opts: { tall?: boolean; onClose?: () => void } = {}): () => void {
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    overlay.classList.remove('open');
    setTimeout(() => overlay.remove(), 200);
    opts.onClose?.();
  };
  const overlay = h(
    'div',
    {
      class: 'overlay',
      onclick: (e) => {
        if (e.target === overlay) close();
        // iOS keeps the keyboard up when a button is tapped (buttons take no focus there); drop it ourselves.
        else if (e.target instanceof Element && e.target.closest('button') && document.activeElement instanceof HTMLElement) document.activeElement.blur();
      },
    },
    h(
      'div',
      { class: `sheet${opts.tall ? ' tall' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'sheet-head' }, h('h2', {}, title), h('button', { type: 'button', class: 'sheet-x', 'aria-label': 'Cerrar', onclick: close }, '×')),
      ...build(close),
    ),
  );
  document.body.append(overlay);
  requestAnimationFrame(() => overlay.classList.add('open'));
  return close;
}

/** Bottom sheet confirmation. Resolves true only on an explicit confirm tap. */
export function confirmSheet(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (v: boolean) => {
      if (answered) return;
      answered = true;
      resolve(v);
    };
    showSheet(
      opts.title,
      (closeSheet) => [
        h('p', { class: 'sheet-text' }, opts.message),
        h('button', { class: `btn ${opts.destructive ? 'danger' : 'primary'}`, onclick: () => { answer(true); closeSheet(); } }, opts.confirmLabel),
        h('button', { class: 'btn plain', onclick: () => { answer(false); closeSheet(); } }, 'Cancelar'),
      ],
      { onClose: () => answer(false) },
    );
  });
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(message: string, kind: 'ok' | 'error' = 'ok'): void {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, message);
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 250);
  }, 2600);
}
