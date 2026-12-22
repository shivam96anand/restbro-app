import {
  formatVariables,
  parseVariables,
  BulkFormat,
} from '../../../shared/environment-bulk';
import type { Globals } from '../../../shared/types';
import { action, check, node, panel } from './controls';

export function editBulk(
  scope: Globals,
  format: BulkFormat,
  changed: () => void,
  initial?: string
): void {
  const { body, footer, status, close } = panel('Bulk edit · ' + format);
  const field = node('textarea', 'env-bulk');
  field.setAttribute('aria-label', format + ' variables');
  field.spellcheck = false;
  field.value = initial ?? formatVariables(scope, format);
  const list = node('div', 'env-hint');
  let secret = initial !== undefined;
  const mark = check('Mark imported keys as secret', secret, (v) => {
    secret = v;
  });
  body.append(
    node(
      'p',
      'env-hint',
      'Merge keys into this scope. Omitted keys are kept. Existing secrets are hidden and stay protected.'
    ),
    field,
    list,
    mark
  );
  const apply = action('Apply changes', () => {
    try {
      const entries = parseVariables(field.value, format);
      for (const [key, value] of Object.entries(entries)) {
        if (scope.variables[key] === value && !secret) continue;
        scope.variables[key] = value;
        if (secret) (scope.variableSecrets ??= {})[key] = true;
      }
      changed();
      close();
    } catch {
      preview();
    }
  });
  apply.classList.add('env-tool--primary');
  const preview = (): void => {
    apply.disabled = true;
    list.textContent = '';
    try {
      const entries = parseVariables(field.value, format);
      const keys = Object.keys(entries);
      const existing = keys.filter((k) =>
        Object.prototype.hasOwnProperty.call(scope.variables, k)
      );
      const conflicts = existing.filter(
        (k) => scope.variables[k] !== entries[k]
      );
      status.textContent =
        keys.length -
        existing.length +
        ' new · ' +
        conflicts.length +
        ' changed · ' +
        (existing.length - conflicts.length) +
        ' unchanged';
      if (conflicts.length)
        list.textContent = 'Will overwrite ' + conflicts.join(', ');
      apply.disabled = !keys.length;
    } catch (error) {
      status.textContent = (error as Error).message;
    }
  };
  field.oninput = preview;
  footer.append(apply);
  preview();
  field.focus();
}
