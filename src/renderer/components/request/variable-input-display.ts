import { templateVariable } from '../../../shared/template-variables';

const prefix = '@env.';

interface InputDisplay {
  source: string;
  text: string;
  bindings: { start: number; end: number; prefixAt: number }[];
}

const displays = new WeakMap<HTMLInputElement, InputDisplay>();

function projectTemplate(source: string): InputDisplay {
  const bindings: InputDisplay['bindings'] = [];
  let hidden = 0;
  const text = source.replace(
    templateVariable,
    (match, name: string, _fallback, offset: number) => {
      if (!name.startsWith(prefix)) return match;
      const start = offset - hidden;
      const prefixAt = start + match.indexOf(prefix);
      const short = match.replace(prefix, '');
      bindings.push({ start, end: start + short.length, prefixAt });
      hidden += prefix.length;
      return short;
    }
  );
  return { source, text, bindings };
}

export function setTemplateInput(
  input: HTMLInputElement,
  source: string
): void {
  const display = projectTemplate(source);
  displays.set(input, display);
  input.value = display.text;
}

/** Keep bindings on untouched placeholders when editing the visible text. */
export function readTemplateInput(input: HTMLInputElement): string {
  const text = input.value;
  const previous = displays.get(input);
  if (previous?.text === text) return previous.source;

  const caret = input.selectionStart ?? text.length;
  let source = text;
  if (previous?.bindings.length) {
    let left = 0;
    while (
      left < caret &&
      left < previous.text.length &&
      previous.text[left] === text[left]
    )
      left++;
    let oldEnd = previous.text.length;
    let newEnd = text.length;
    while (
      oldEnd > left &&
      newEnd > left &&
      previous.text[oldEnd - 1] === text[newEnd - 1]
    ) {
      oldEnd--;
      newEnd--;
    }
    for (const { start, end, prefixAt } of previous.bindings
      .slice()
      .reverse()) {
      if (end > left && start < oldEnd) continue;
      const at = prefixAt + (start >= oldEnd ? newEnd - oldEnd : 0);
      source = source.slice(0, at) + prefix + source.slice(at);
    }
  }

  const display = projectTemplate(source);
  displays.set(input, display);
  if (display.text !== text) {
    // A paste or picker selection can introduce several explicit references.
    const selectionEnd = input.selectionEnd ?? caret;
    const direction = input.selectionDirection ?? 'none';
    const inserted = projectTemplate(text);
    const offset = (position: number): number =>
      inserted.bindings.reduce((result, binding, index) => {
        const at = binding.prefixAt + index * prefix.length;
        return result - Math.min(prefix.length, Math.max(0, position - at));
      }, position);
    input.value = display.text;
    input.setSelectionRange(offset(caret), offset(selectionEnd), direction);
  }
  return source;
}

export function displayEnvironmentReferences(text: string): string {
  return projectTemplate(text).text;
}
