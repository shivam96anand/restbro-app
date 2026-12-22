import { invalidateEnvironmentTokens } from './environment-tokens';
import { validVariableKey } from '../../../shared/environment-bulk';
import type { Globals } from '../../../shared/types';
import { action, check, choose, node, panel } from './controls';
import type { EnvironmentManager } from './environment-manager';
import { showConfirmDialog } from '../../utils/confirm-dialog';

export function saveSelection(text: string, manager: EnvironmentManager): void {
  if (!text) {
    document.dispatchEvent(
      new CustomEvent('show-toast', {
        detail: { type: 'info', message: 'Select a response value first.' },
      })
    );
    return;
  }
  let value = text;
  if (text.trim().startsWith('"')) {
    try {
      const decoded = JSON.parse(text);
      if (typeof decoded === 'string') value = decoded;
    } catch {
      /* A partial selection stays literal. */
    }
  }
  const { body, footer, status, close } = panel('Save selection as variable');
  const key = node('input', 'env-filter');
  key.placeholder = 'Variable name';
  const target = choose(
    'Scope',
    [['', 'Globals'], ...manager.getEnvironments().map((e) => [e.id, e.name])],
    manager.getActiveEnvironmentId() ?? '',
    () => {}
  );
  let secret = true;
  body.append(
    node(
      'p',
      'env-hint',
      value.length +
        ' characters selected. The original response remains in history.'
    ),
    key,
    target,
    check('Secret', secret, (v) => {
      secret = v;
    })
  );
  key.focus();
  const save = action('Save variable', async () => {
    const name = key.value.trim();
    if (!validVariableKey(name)) {
      status.textContent = 'Enter a valid variable name.';
      return;
    }
    save.disabled = true;
    try {
      const state = await window.restbro.store.get();
      const id = target.value;
      const scope: Globals | undefined = id
        ? state.environments.find((e) => e.id === id)
        : (state.globals ?? { variables: {} });
      if (!scope) throw new Error();
      if (
        Object.prototype.hasOwnProperty.call(scope.variables, name) &&
        !(await showConfirmDialog({
          title: 'Replace variable?',
          message: 'Overwrite ' + name + ' in this scope?',
          confirmLabel: 'Replace',
        }))
      )
        return;
      scope.variables[name] = value;
      if (secret) (scope.variableSecrets ??= {})[name] = true;
      delete scope.variableDisabled?.[name];
      if (id) {
        await window.restbro.store.set({ environments: state.environments });
        manager.setEnvironments(state.environments);
      } else await window.restbro.store.set({ globals: scope });
      invalidateEnvironmentTokens();
      document.dispatchEvent(
        new CustomEvent(id ? 'environment-changed' : 'globals-updated')
      );
      close();
    } catch {
      status.textContent =
        'Unable to save. Check the scope and system keychain.';
    } finally {
      save.disabled = false;
    }
  });
  save.classList.add('env-tool--primary');
  footer.append(save);
}
