import { h } from './dom';

export interface Option<T extends string> {
  value: T;
  label: string;
}

/** iOS-style segmented control. */
export function segmented<T extends string>(options: readonly Option<T>[], initial: T, onChange: (v: T) => void, label: string): HTMLElement {
  const root = h('div', { class: 'segmented', role: 'group', 'aria-label': label });
  const draw = (value: T) => {
    root.replaceChildren(
      ...options.map((o) =>
        h('button', { type: 'button', class: o.value === value ? 'on' : '', 'aria-pressed': String(o.value === value), onclick: () => { draw(o.value); onChange(o.value); } }, o.label),
      ),
    );
  };
  draw(initial);
  return root;
}

/** Tap to select, tap again to clear. */
export function chips(items: readonly Option<string>[], selected: string | undefined, onChange: (v: string | undefined) => void, label: string): HTMLElement {
  const root = h('div', { class: 'chips', role: 'group', 'aria-label': label });
  const draw = (value: string | undefined) => {
    root.replaceChildren(
      ...items.map((o) =>
        h('button', { type: 'button', class: `chip${o.value === value ? ' on' : ''}`, 'aria-pressed': String(o.value === value), onclick: () => { const next = o.value === value ? undefined : o.value; draw(next); onChange(next); } }, o.label),
      ),
    );
  };
  draw(selected);
  return root;
}

export function field(label: string, control: Node): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control);
}

export function select(options: readonly Option<string>[], value: string | undefined, onChange: (v: string) => void, label: string): HTMLSelectElement {
  const el = h(
    'select',
    { 'aria-label': label, onchange: () => onChange(el.value) },
    ...options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label)),
  );
  return el;
}

/** Single choice shown as chips; unlike `chips`, tapping the selected one does not clear it. */
export function choice(items: readonly Option<string>[], selected: string, onChange: (v: string) => void, label: string): HTMLElement {
  const root = h('div', { class: 'chips', role: 'group', 'aria-label': label });
  const draw = (value: string) => {
    root.replaceChildren(
      ...items.map((o) =>
        h('button', { type: 'button', class: `chip${o.value === value ? ' on' : ''}`, 'aria-pressed': String(o.value === value), onclick: () => { draw(o.value); onChange(o.value); } }, o.label),
      ),
    );
  };
  draw(selected);
  return root;
}
