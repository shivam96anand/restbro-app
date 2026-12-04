/** @vitest-environment jsdom */
import type { ApiRequest } from '../../../../shared/types';
import { composeFinalRequest } from '../../../../main/modules/variables';
import { resolveRequestVariables } from '../request-variable-resolver';
import { afterEach, expect, it, vi } from 'vitest';
import {
  handleAutocompleteKeydown,
  showAutocomplete,
  cleanupAutocomplete,
} from '../variable-autocomplete';
import { resolveVariable } from '../variable-detection';

const env = {
  id: 'e',
  name: 'QA',
  variables: { host: 'env' },
  variableSecrets: { host: true },
};
const globals = {
  variables: { host: 'global', empty: '' },
  variableSecrets: { host: true },
};
const folders = { host: 'folder', empty: '' };
const input = document.createElement('input');

afterEach(() => {
  cleanupAutocomplete(input);
  document.body.replaceChildren();
});

it('offers all sources with the same name, masks secrets, and replaces the complete existing reference', () => {
  document.body.append(input);
  input.value = 'https://{{host}}/data';
  input.setSelectionRange(14, 14);
  showAutocomplete(input, env, globals, folders);
  const choices = Array.from(
    document.querySelectorAll('.variable-autocomplete-item')
  );
  expect(
    choices.map((c) => c.querySelector('.variable-badge')?.textContent)
  ).toEqual(['[Environment]', '[Folder]', '[Global]']);
  expect(
    choices.map((c) => c.querySelector('.variable-value')?.textContent)
  ).toEqual(['••••••', 'folder', '••••••']);
  choices[2].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  expect(input.value).toBe('https://{{@global.host}}/data');
  expect(input.selectionStart).toBe(input.value.indexOf('/data'));
  expect(resolveVariable('@global.host', env, globals, folders)).toEqual({
    value: 'global',
    source: 'Global variables',
    secret: true,
  });
});

it('accepts keyboard choices filtered by source and treats empty values as defined', () => {
  document.body.append(input);
  input.value = '{{@folder.em';
  input.setSelectionRange(input.value.length, input.value.length);
  showAutocomplete(input, env, globals, folders);
  expect(
    handleAutocompleteKeydown(
      new KeyboardEvent('keydown', { key: 'Enter' }),
      input
    )
  ).toBe(true);
  expect(input.value).toBe('{{@folder.empty}}');
  expect(resolveVariable('@folder.empty', env, globals, folders)).toEqual({
    value: '',
    source: 'Folder variables',
  });
});

it('changes the source without removing the existing default or the rest of the URL', () => {
  document.body.append(input);
  input.value = '{{host:https://example.test/base}}/items';
  input.setSelectionRange(6, 6);
  showAutocomplete(input, env, globals, folders);
  const folder = Array.from(
    document.querySelectorAll('.variable-autocomplete-item')
  ).find(
    (option) =>
      option.querySelector('.variable-badge')?.textContent === '[Folder]'
  )!;
  folder.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  expect(input.value).toBe('{{@folder.host:https://example.test/base}}/items');
});

it('produces the same URL, params, headers, body and auth in preview and the send path', async () => {
  const sources = {
    requestVars: { key: 'local' },
    envVars: { key: 'env' },
    folderVars: { key: 'folder' },
    globalVars: { key: 'global' },
  };
  const activeEnvironment = {
    id: 'env',
    name: 'Test',
    variables: sources.envVars,
  };
  const globals = { variables: sources.globalVars };
  const request: ApiRequest = {
    id: 'request',
    name: 'scoped',
    method: 'POST',
    collectionId: 'child',
    variables: sources.requestVars,
    url: 'https://example.test/{{@global.key}}',
    params: [{ key: 'k', value: '{{@folder.key}}', enabled: true }],
    headers: { 'X-Env': '{{@env.key}}' },
    body: { type: 'json', content: '{"key":"{{@global.key}}"}' },
    auth: { type: 'bearer', config: { token: '{{@folder.key}}' } },
  };
  vi.stubGlobal('window', {
    restbro: {
      store: {
        getVariableContext: async () => ({
          activeEnvironment,
          globals,
          folderVars: sources.folderVars,
        }),
      },
    },
  });
  try {
    const final = composeFinalRequest(
      request,
      activeEnvironment,
      globals,
      sources.folderVars
    );
    expect(final.url).toBe('https://example.test/global');
    expect(final.headers).toEqual({ 'X-Env': 'env' });
    expect(final.auth.config.token).toBe('folder');
    expect(await resolveRequestVariables(request)).toMatchObject(final);
  } finally {
    vi.unstubAllGlobals();
  }
});
