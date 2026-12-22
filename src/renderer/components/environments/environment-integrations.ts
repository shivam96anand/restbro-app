import type {
  Collection,
  Environment,
  Globals,
  VaultImport,
} from '../../../shared/types';
import { validVariableKey } from '../../../shared/environment-bulk';
import { action, choose, check, node, panel } from './controls';
import { showConfirmDialog } from '../../utils/confirm-dialog';
import type { EnvironmentDialogState } from './EnvironmentDialogUI';

export function collectionDefaults(
  state: EnvironmentDialogState,
  collections: Collection[],
  refresh: () => void
): void {
  const { body, status } = panel('Collection defaults');
  const all = state.workingEnvs;
  const folders = collections.filter((c) => c.type === 'folder');
  status.textContent = folders.length
    ? 'An explicit selection wins. Otherwise the nearest folder default applies.'
    : 'Create a collection folder first.';
  const search = node('input', 'env-filter');
  search.placeholder = 'Search folders…';
  const list = node('div', 'env-scroll');
  body.append(search, list);
  const options = [['', 'Inherit'], ...all.map((e) => [e.id, e.name])];
  for (const folder of folders) {
    const row = node('div', 'env-tools env-default');
    const path = [folder.name];
    let current = folder;
    const seen = new Set<string>();
    while (current.parentId && !seen.has(current.id)) {
      seen.add(current.id);
      const parent = folders.find((f) => f.id === current.parentId);
      if (!parent) break;
      path.unshift(parent.name);
      current = parent;
    }
    row.append(
      node('span', 'env-hint', path.join(' / ')),
      choose(
        'Default for ' + folder.name,
        options,
        all.find((e) => e.defaultFor?.includes(folder.id))?.id ?? '',
        (id) => {
          for (const env of all) {
            if (env.defaultFor)
              env.defaultFor = env.defaultFor.filter((f) => f !== folder.id);
            if (env.id === id) (env.defaultFor ??= []).push(folder.id);
          }
          refresh();
        }
      )
    );
    list.append(row);
  }
  search.oninput = (): void =>
    Array.from(list.children).forEach((el) => {
      (el as HTMLElement).hidden = !el.firstChild?.textContent
        ?.toLowerCase()
        .includes(search.value.toLowerCase());
    });
}

async function readFile(scope: Globals, refresh: () => void): Promise<void> {
  const { body, footer, status, close } = panel('Import .env');
  const result = await window.restbro.store.importDotenv();
  if (!result.ok) {
    if (result.error) status.textContent = result.error;
    else close();
    return;
  }
  const entries = Object.entries(result.values);
  const conflicts = entries.filter(([key]) =>
    Object.prototype.hasOwnProperty.call(scope.variables, key)
  );
  const list = node('div', 'env-scroll');
  for (const [key] of entries) {
    const row = node('div', 'env-default', key);
    if (Object.prototype.hasOwnProperty.call(scope.variables, key))
      row.append(node('span', 'env-warn', ' · replaces existing value'));
    list.append(row);
  }
  let secret = true;
  body.append(
    list,
    check('Protect all imported values as secrets', true, (v) => {
      secret = v;
    })
  );
  status.textContent =
    entries.length + ' keys · ' + conflicts.length + ' replacements';
  const apply = action('Import', async () => {
    if (
      conflicts.length &&
      !(await showConfirmDialog({
        title: 'Replace existing values?',
        message: 'Overwrite ' + conflicts.length + ' variables?',
        confirmLabel: 'Replace',
      }))
    )
      return;
    for (const [key, value] of entries) {
      scope.variables[key] = value;
      if (secret) (scope.variableSecrets ??= {})[key] = true;
    }
    refresh();
    close();
  });
  apply.disabled = !entries.length;
  footer.append(apply);
}

function vault(
  scope: Globals,
  id: string | undefined,
  save: () => Promise<void>,
  refresh: () => void
): void {
  const { body, footer, status, close } = panel('Import a vault secret');
  const key = node('input', 'env-filter');
  key.placeholder = 'Variable name';
  const ref = node('input', 'env-filter');
  ref.placeholder = 'op://vault/item/field';
  const type = choose(
    'Vault',
    [
      ['1password', '1Password CLI'],
      ['bitwarden', 'Bitwarden CLI'],
    ],
    '1password',
    (v) => {
      ref.value = '';
      ref.placeholder =
        v === '1password' ? 'op://vault/item/field' : 'Bitwarden item UUID';
    }
  );
  body.append(
    type,
    key,
    ref,
    node(
      'p',
      'env-hint',
      'Uses your signed-in CLI. Bitwarden needs an unlocked CLI session. This saves a local encrypted copy. Import again after rotation.'
    )
  );
  const submit = action('Import secret', async () => {
    const name = key.value.trim();
    if (!validVariableKey(name) || !ref.value.trim()) {
      status.textContent = 'Enter a valid name and vault reference.';
      return;
    }
    submit.disabled = true;
    status.textContent = 'Waiting for vault…';
    try {
      await save();
      const result = await window.restbro.store.importVault({
        provider: type.value as VaultImport['provider'],
        key: name,
        reference: ref.value.trim(),
        environmentId: id,
      });
      if (!result.ok) {
        status.textContent = result.error ?? 'Cancelled';
        return;
      }
      const current = await window.restbro.store.get();
      const value = (
        id ? current.environments.find((e) => e.id === id) : current.globals
      )?.variables[name];
      if (!value) throw new Error();
      scope.variables[name] = value;
      (scope.variableSecrets ??= {})[name] = true;
      delete scope.variableDisabled?.[name];
      refresh();
      await save();
      close();
    } catch {
      status.textContent = 'Unable to import. Check the CLI and keychain.';
    } finally {
      submit.disabled = false;
    }
  });
  footer.append(submit);
  key.focus();
}

export function integrations(
  state: EnvironmentDialogState,
  refresh: () => void,
  save: () => Promise<void>
): void {
  const scope =
    state.activeTab === 'globals'
      ? state.workingGlobals
      : state.workingEnvs.find((e) => e.id === state.selectedEnvId);
  if (!scope) return;
  const { body, status, close } = panel(
    'Import and export · ' + ('name' in scope ? scope.name : 'Globals')
  );
  body.append(
    action('Import .env file', () => {
      close();
      void readFile(scope, refresh);
    }),
    action('Export .env without secrets', async () => {
      const result = await window.restbro.store.exportDotenv(scope);
      if (result.ok) close();
      else status.textContent = result.error ?? 'Cancelled';
    }),
    action('Import from 1Password or Bitwarden', () => {
      close();
      vault(scope, (scope as Environment).id, save, refresh);
    }),
    node(
      'p',
      'env-hint',
      'File exports contain enabled local values only. Inherited keys and secret values are excluded.'
    )
  );
}
