import { attachThemedSelect } from '../../utils/themed-select';
export function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = '',
  text = ''
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = cls;
  if (text) el.textContent = text;
  return el;
}
export function action(
  text: string,
  run: () => void,
  title = text
): HTMLButtonElement {
  const button = node('button', 'env-tool', text);
  button.type = 'button';
  button.title = title;
  button.onclick = run;
  return button;
}
export function choose(
  label: string,
  items: string[][],
  selected: string,
  run: (id: string) => void
): HTMLSelectElement {
  const el = node('select', 'env-select');
  el.setAttribute('aria-label', label);
  el.title = label;
  items.forEach(([id, text]) => el.add(new Option(text, id)));
  el.value = selected;
  el.onchange = (): void => run(el.value);
  attachThemedSelect(el, { searchable: items.length > 10 });
  return el;
}
export function check(
  label: string,
  checked: boolean,
  run: (checked: boolean) => void
): HTMLLabelElement {
  const el = node('label', 'env-check');
  const input = node('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.onchange = (): void => run(input.checked);
  input.setAttribute('aria-label', label);
  el.append(input, label);
  return el;
}
export function panel(
  title: string,
  wide = false
): {
  body: HTMLDivElement;
  footer: HTMLDivElement;
  status: HTMLSpanElement;
  close: () => void;
} {
  const previous = document.activeElement as HTMLElement | null;
  const shade = node('div', 'env-shade');
  const box = node('section', 'env-panel' + (wide ? ' env-panel--wide' : ''));
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title);
  const close = (): void => {
    shade.remove();
    previous?.focus();
  };
  const head = node('div', 'env-tools');
  head.append(
    node('strong', 'env-panel__title', title),
    action('Close', close)
  );
  const body = node('div', 'env-panel__body');
  const footer = node('div', 'env-tools');
  const status = node('span', 'env-hint');
  status.setAttribute('role', 'status');
  footer.append(status);
  box.append(head, body, footer);
  shade.append(box);
  document.body.append(shade);
  shade.tabIndex = -1;
  shade.focus();
  shade.onkeydown = (e): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
    if (e.key === 'Tab') {
      const list = Array.from(
        box.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select, textarea'
        )
      ).filter((el) => el.getClientRects().length);
      const first = list[0],
        last = list[list.length - 1];
      if (
        e.shiftKey &&
        (document.activeElement === first || document.activeElement === shade)
      ) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    }
  };
  return { body, footer, status, close };
}
