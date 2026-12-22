import {
  Workspace,
  requestReferences,
  requestList,
  renameWorkspace,
  inspectReferences,
  references,
  VariableOwner,
} from '../../../shared/environment-usage';
import {
  enabled,
  effectiveEnvironment,
  publicValues,
} from '../../../shared/environment-values';
import { validVariableKey } from '../../../shared/environment-bulk';
import { showConfirmDialog } from '../../utils/confirm-dialog';
import { buildFolderVars } from '../request/variable-detection';
import type { EnvironmentDialogState } from './EnvironmentDialogUI';
import { action, choose, node, panel } from './controls';

export function showUsages(
  state: EnvironmentDialogState,
  workspace: Workspace,
  refresh: () => void,
  leave: () => void
): void {
  const all = state.workingEnvs;
  const env = all.find((e) => e.id === state.selectedEnvId);
  const global = state.activeTab === 'globals';
  const owner: VariableOwner = global ? 'global' : 'env';
  const scope = global ? state.workingGlobals : env;
  if (!scope) return;
  const { body, status, close } = panel('Find usages', true);
  const bar = node('div', 'env-tools');
  const search = node('input', 'env-filter');
  search.placeholder = 'Find a variable…';
  const filter = choose(
    'Usage',
    [
      ['all', 'All variables'],
      ['unused', 'Unused'],
      ['issues', 'Issues'],
    ],
    'all',
    () => render()
  );
  const results = node('div', 'env-scroll');
  bar.append(search, filter);
  body.append(bar, results);
  const requests = requestList(workspace);
  const scopes = global ? [state.workingGlobals] : all;
  const index = new Map<string, Map<string, (typeof requests)[number]>>();
  const linksByKey = new Map<string, Set<string>>();
  function updateIndex(): void {
    index.clear();
    linksByKey.clear();
    for (const item of requests) {
      for (const ref of requestReferences(item.request)) {
        if (
          ref.scope
            ? ref.scope !== owner
            : Object.prototype.hasOwnProperty.call(
                item.request.variables ?? {},
                ref.name
              )
        )
          continue;
        const matches =
          index.get(ref.name) ?? new Map<string, (typeof requests)[number]>();
        matches.set(item.request.id, item);
        index.set(ref.name, matches);
      }
    }
    for (const [name, value] of Object.entries(scope!.variables)) {
      for (const ref of references(value)) {
        if (ref.scope && ref.scope !== owner) continue;
        const links = linksByKey.get(ref.name) ?? new Set<string>();
        links.add(name);
        linksByKey.set(ref.name, links);
      }
    }
  }
  updateIndex();
  const render = (rebuild = false): void => {
    if (rebuild) updateIndex();
    const active = effectiveEnvironment(all, env?.id);
    const globals = enabled(state.workingGlobals);
    results.replaceChildren();
    const keys = Object.keys(scope.variables).filter(
      (k) =>
        validVariableKey(k) &&
        k.toLowerCase().includes(search.value.toLowerCase())
    );
    const table = node('table', 'env-grid');
    results.append(table);
    const head = table.createTHead().insertRow();
    for (const text of ['Key', 'Referenced by', 'Action'])
      head.append(node('th', '', text));
    const rows = table.createTBody();
    for (const key of keys) {
      const found =
        index.get(key) ?? new Map<string, (typeof requests)[number]>();
      const links = Array.from(linksByKey.get(key) ?? []);
      const ref = '{{@' + owner + '.' + key + '}}';
      const issue = inspectReferences(
        { id: '', name: '', url: ref, headers: {}, method: 'GET' },
        { envVars: active?.variables, globalVars: globals.variables }
      ).find((r) => r.problem)?.problem;
      if (
        (filter.value === 'unused' && (found.size || links.length)) ||
        (filter.value === 'issues' && !issue)
      )
        continue;
      const row = rows.insertRow();
      row.insertCell().textContent = key;
      const cell = row.insertCell();
      if (issue) cell.append(node('span', 'env-warn', issue));
      if (!found.size && !links.length) cell.append(' No direct usages');
      for (const name of links)
        cell.append(node('span', 'env-hint', ' ' + name + ' '));
      found.forEach(({ request, collectionId }) =>
        cell.append(
          action(request.name || request.method, () => {
            close();
            leave();
            workspace.open(request, collectionId);
          })
        )
      );
      row.insertCell().append(
        action('Rename…', () => {
          const p = panel('Rename ' + key);
          const input = node('input', 'env-filter');
          input.value = key;
          p.body.append(
            node(
              'p',
              'env-hint',
              'Updates ' +
                (global ? 'globals' : 'all environments') +
                ' and matching references in saved requests and open tabs. Explicit references to other scopes are unchanged.'
            ),
            input
          );
          input.focus();
          input.select();
          p.footer.append(
            action('Rename everywhere', async () => {
              const next = input.value.trim();
              if (!validVariableKey(next) || key === next) {
                p.status.textContent = 'Enter a different valid name.';
                return;
              }
              if (
                !(await showConfirmDialog({
                  title: 'Rename variable?',
                  message:
                    'Replace ' +
                    key +
                    ' with ' +
                    next +
                    ' across ' +
                    found.size +
                    ' requests?',
                  confirmLabel: 'Rename',
                }))
              )
                return;
              try {
                renameWorkspace(
                  workspace,
                  scopes,
                  owner,
                  key,
                  next,
                  global ? all : [state.workingGlobals]
                );
                refresh();
                workspace.save();
                p.close();
                render(true);
              } catch (error) {
                p.status.textContent = (error as Error).message;
              }
            })
          );
        })
      );
    }
    status.textContent =
      rows.rows.length +
      ' variables · Direct references across saved requests and open tabs. Unqualified references may resolve differently by environment.';
  };
  search.oninput = (): void => render();
  render();
}

export function inspectRequest(
  workspace: Workspace,
  env: EnvironmentDialogState['workingEnvs'][number] | undefined,
  globals: EnvironmentDialogState['workingGlobals']
): void {
  const { body, status } = panel('Variables in request', true);
  const tab = workspace.active;
  if (!tab) {
    status.textContent = 'Open a request to inspect its variables.';
    return;
  }
  const opts = {
    requestVars: tab.request.variables,
    folderVars: buildFolderVars(tab.collectionId, workspace.collections),
    envVars: publicValues(env),
    globalVars: publicValues(enabled(globals)),
  };
  const rows = inspectReferences(tab.request, opts);
  const table = node('table', 'env-grid');
  body.append(
    node(
      'strong',
      '',
      tab.request.name + ' · ' + (env?.name ?? 'No environment')
    ),
    table
  );
  const head = table.createTHead().insertRow();
  for (const text of ['Reference', 'Source', 'Value', 'Status'])
    head.append(node('th', '', text));
  const tbody = table.createTBody();
  for (const row of rows) {
    const tr = tbody.insertRow();
    for (const text of [
      row.key,
      row.source,
      row.value ?? '—',
      row.problem ?? 'OK',
    ])
      tr.insertCell().textContent = text;
  }
  status.textContent = rows.length
    ? rows.length + ' references including nested values · Secrets masked'
    : 'No variables in this request.';
}
