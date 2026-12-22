/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest';
import { saveSelection } from '../save-selection';
import { EnvironmentManager } from '../environment-manager';
import { EnvironmentVariablesManager } from '../EnvironmentVariablesManager';
import { compareEnvironments } from '../environment-compare';
import type { Environment } from '../../../../shared/types';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const env = (): Environment => ({
  id: 'qa',
  name: 'QA',
  variables: { token: 'test-value', host: 'test.test' },
  variableSecrets: { token: true },
});
it('does not reveal secret values through comparison or filter results', () => {
  const scope = env();
  compareEnvironments(
    [scope, { ...env(), id: 'b', name: 'B' }],
    'qa',
    () => {}
  );
  expect(document.body.textContent).not.toContain('test-value');
  expect(document.body.textContent).toContain('••••••');
  const table = EnvironmentVariablesManager.renderVariablesSection(scope);
  const filter = table.querySelector<HTMLInputElement>('.env-filter')!;
  filter.value = 'test-value';
  filter.dispatchEvent(new Event('input'));
  expect(table.querySelector('.env-row:not([hidden])')).toBeNull();
});
it('saves a JSON selection to the active scope as a secret by default', async () => {
  const scope = env();
  const set = vi.fn();
  Object.assign(window, {
    restbro: {
      store: { get: vi.fn().mockResolvedValue({ environments: [scope] }), set },
    },
  });
  const manager = new EnvironmentManager();
  manager.setEnvironments([scope]);
  manager.setActiveEnvironment(scope.id);
  saveSelection('"test-only"', manager);
  expect(document.body.textContent).not.toContain('test-only');
  document.querySelector<HTMLInputElement>('.env-filter')!.value = 'picked';
  document.querySelector<HTMLButtonElement>('.env-tool--primary')!.click();
  await vi.waitFor(() => expect(set).toHaveBeenCalledOnce());
  expect(manager.getActiveEnvironment()?.variables.picked).toBe('test-only');
  expect(manager.getActiveEnvironment()?.variableSecrets?.picked).toBe(true);
});
