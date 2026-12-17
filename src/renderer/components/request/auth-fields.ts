import { readTemplateInput, setTemplateInput } from './variable-input-display';

type AuthField = HTMLInputElement | HTMLSelectElement;
const selector = 'input[data-field], select[data-field]';

/** Persist and resolve the original templates, even when the editor hides @env. */
export function readAuthFields(): Record<string, string> {
  const config: Record<string, string> = {};
  const root = document.getElementById('auth-config');
  root?.querySelectorAll<AuthField>(selector).forEach((field) => {
    config[field.dataset.field!] =
      field instanceof HTMLInputElement
        ? readTemplateInput(field)
        : field.value;
  });
  return config;
}

export function loadAuthFields(config: Record<string, string>): void {
  const root = document.getElementById('auth-config');
  root?.querySelectorAll<AuthField>(selector).forEach((field) => {
    const value = config[field.dataset.field!];
    if (typeof value !== 'string') return;
    if (field instanceof HTMLInputElement) setTemplateInput(field, value);
    else field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
