import { h } from './dom';

// What the user left open stays open while the app runs: every change redraws the screen.
const opened = new Map<string, boolean>();

/** A folding block: a one-line summary that opens to show its content. */
export function fold(id: string, summary: (Node | null)[], body: (Node | null)[], startOpen = false): HTMLDetailsElement {
  const el = h(
    'details',
    { class: `fold fold-${id}`, open: opened.get(id) ?? startOpen },
    h('summary', {}, ...summary),
    h('div', { class: 'fold-body' }, ...body),
  );
  el.addEventListener('toggle', () => opened.set(id, el.open));
  return el;
}
