import type { Environment } from '../../../shared/types';
import { effectiveEnvironment, MASK } from '../../../shared/environment-values';
import { validVariableKey } from '../../../shared/environment-bulk';
import { showConfirmDialog } from '../../utils/confirm-dialog';
import { action, choose, node, panel } from './controls';

export function copyValue(
  source: Environment,
  target: Environment,
  key: string
): void {
  target.variables[key] = source.variables[key];
  (target.variableSecrets ??= {})[key] =
    target.variableSecrets[key] === true ||
    source.variableSecrets?.[key] === true;
  (target.variableDescriptions ??= {})[key] =
    source.variableDescriptions?.[key] ?? '';
  delete target.variableDisabled?.[key];
}

export function compareEnvironments(
  all: Environment[],
  selected: string | null,
  change: () => void
): void {
  const { body, footer, status } = panel('Compare environments', true);
  const bar = node('div', 'env-tools');
  const search = node('input', 'env-filter');
  search.placeholder = 'Filter keys…';
  const options = all.map((e) => [e.id, e.name]);
  const destination = choose('Copy to', options, selected ?? all[0].id, () =>
    render()
  );
  const filter = choose(
    'Show rows',
    [
      ['all', 'All keys'],
      ['changed', 'Different'],
      ['missing', 'Missing'],
      ['equal', 'Identical'],
    ],
    'all',
    () => render()
  );
  bar.append(filter, node('span', 'env-hint', 'Copy to'), destination, search);
  const table = node('table', 'env-grid');
  const scroll = node('div', 'env-scroll');
  scroll.append(table);
  body.append(bar, scroll);
  status.textContent =
    'Values include inherited keys. Copy creates a local override. Secrets stay masked.';
  const render = (): void => {
    table.replaceChildren();
    const scopes = all.map((e) => effectiveEnvironment(all, e.id)!);
    const keys = Array.from(
      new Set(scopes.flatMap((s) => Object.keys(s.variables)))
    )
      .filter(validVariableKey)
      .sort();
    const head = table.createTHead().insertRow();
    for (const label of ['Variable', ...all.map((e) => e.name)])
      head.append(node('th', '', label));
    const rows = table.createTBody();
    for (const key of keys) {
      if (!key.toLowerCase().includes(search.value.toLowerCase())) continue;
      const values: (string | undefined)[] = scopes.map(
        (s) => s.variables[key]
      );
      const kind = values.includes(undefined)
        ? 'missing'
        : new Set(values).size === 1
          ? 'equal'
          : 'changed';
      if (filter.value !== 'all' && filter.value !== kind) continue;
      const row = rows.insertRow();
      row.insertCell().textContent = key;
      scopes.forEach((scope, i) => {
        const cell = row.insertCell();
        if (values[i] === undefined) {
          cell.append(node('span', 'env-warn', 'Missing'));
          return;
        }
        cell.append(
          node(
            'span',
            '',
            scope.variableSecrets?.[key] ? MASK : values[i] || '(empty)'
          )
        );
        if (scope.id !== destination.value) {
          const target = all.find((e) => e.id === destination.value)!;
          cell.append(
            action(
              'Copy',
              async () => {
                if (
                  !(await showConfirmDialog({
                    title: 'Copy variable?',
                    message:
                      'Set ' +
                      key +
                      ' in ' +
                      target.name +
                      ' from ' +
                      scope.name +
                      '?',
                    confirmLabel: 'Copy',
                  }))
                )
                  return;
                copyValue(scope, target, key);
                change();
                render();
              },
              'Copy ' + key + ' to ' + target.name
            )
          );
        }
      });
    }
    if (!rows.rows.length)
      rows.insertRow().insertCell().textContent = 'No matching keys';
  };
  footer.classList.add('env-compare-footer');
  search.oninput = render;
  render();
}
