import type { Environment } from '../../../shared/types';
import {
  chain,
  effectiveEnvironment,
  MASK,
} from '../../../shared/environment-values';
import { action, choose, node } from './controls';
import { copyValue } from './environment-compare';

export function settings(
  env: Environment,
  all: Environment[],
  refresh: () => void
): HTMLDivElement {
  const bar = node('div', 'env-tools');
  const candidates = all.filter((other) => {
    try {
      return !chain(other, all).some((parent) => parent.id === env.id);
    } catch {
      return false;
    }
  });
  bar.append(
    node('span', 'env-hint', 'Inherits from'),
    choose(
      'Parent environment',
      [['', 'None'], ...candidates.map((e) => [e.id, e.name])],
      env.parentId ?? '',
      (v) => {
        env.parentId = v || undefined;
        refresh();
      }
    )
  );
  bar.append(
    node('span', 'env-hint', 'Protection'),
    choose(
      'Environment protection',
      [
        ['', 'Standard'],
        ['confirm', 'Confirm writes'],
        ['readonly', 'Read-only'],
      ],
      env.protection ?? '',
      (v) => {
        env.protection = (v || undefined) as Environment['protection'];
        refresh();
      }
    )
  );
  const protection = effectiveEnvironment(all, env.id)?.protection;
  if (protection)
    bar.append(
      node(
        'span',
        'env-warn',
        protection === 'readonly'
          ? 'Writes and load tests blocked'
          : 'Confirm writes and load tests'
      )
    );
  return bar;
}

export function inheritedRows(
  env: Environment,
  all: Environment[],
  refresh: () => void
): HTMLDetailsElement {
  const block = node('details', 'env-inherited');
  const parent = effectiveEnvironment(all, env.parentId);
  if (!parent) {
    block.hidden = true;
    return block;
  }
  const keys = Object.keys(parent.variables).filter(
    (k) => !(k in env.variables) || env.variableDisabled?.[k]
  );
  block.append(
    node('summary', '', keys.length + ' inherited from ' + parent.name)
  );
  for (const key of keys) {
    const row = node('div', 'env-tools');
    row.append(
      node('code', '', key),
      node(
        'span',
        'env-hint',
        parent.variableSecrets?.[key] ? MASK : parent.variables[key]
      ),
      action('Override', () => {
        copyValue(parent, env, key);
        refresh();
      })
    );
    block.append(row);
  }
  return block;
}
