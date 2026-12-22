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
import { RequestFormHandler } from '../request-form-handler';
import { resolveVariable } from '../variable-detection';
import { addVariableHighlighting } from '../variable-highlighting';
import { addVariableTooltips } from '../variable-input-tooltips';
import { removeGlobalTooltip } from '../variable-tooltip';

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
  removeGlobalTooltip();
  cleanupAutocomplete(input);
  document.body.replaceChildren();
});

it('edits and displays saved environment URL references without exposing their scope prefix', () => {
  document.body.innerHTML =
    '<input id="request-url"><div id="url-preview"><span class="url-preview__value"></span></div>';
  const field = document.querySelector('input')!;
  const update = vi.fn();
  const form = new RequestFormHandler(update);
  form.setupRequestForm();
  form.loadBasicRequestData({
    method: 'GET',
    url: '{{@env.host}}/{{@env.empty:fallback}}/{{host}}',
  } as ApiRequest);
  form.setVariableContext({
    activeEnvironment: env,
    globals,
    folderVars: folders,
  });
  form.refreshAllInputHighlighting();
  expect(field.value).toBe('{{host}}/{{empty:fallback}}/{{host}}');
  expect(document.querySelector('.url-preview__value')?.textContent).toBe(
    '••••••/fallback/••••••'
  );
  const highlight = document.querySelector('.variable-highlight')!;
  expect(highlight.textContent).toBe('{{host}}');
  highlight.dispatchEvent(new MouseEvent('mouseenter'));
  expect(document.querySelector('.variable-tooltip-name')?.textContent).toBe(
    'host'
  );
  expect(document.querySelector('.variable-tooltip-value')?.textContent).toBe(
    '••••••'
  );
  field.setRangeText('api/', 0, 0, 'end');
  field.dispatchEvent(new Event('input'));
  expect(update).toHaveBeenLastCalledWith({
    url: 'api/{{@env.host}}/{{@env.empty:fallback}}/{{host}}',
  });
  form.loadBasicRequestData({ method: 'GET', url: '{{host}}' } as ApiRequest);
  field.setRangeText('/new', field.value.length, field.value.length, 'end');
  field.dispatchEvent(new Event('input'));
  expect(update).toHaveBeenLastCalledWith({ url: '{{host}}/new' });
});

it('keeps the caret in visible URL coordinates and saves the chosen environment binding', () => {
  document.body.innerHTML = '<input id="request-url">';
  const field = document.querySelector('input')!;
  const update = vi.fn();
  const form = new RequestFormHandler(update);
  form.setupRequestForm();
  form.setVariableContext({
    activeEnvironment: env,
    globals,
    folderVars: folders,
  });
  field.value = '{{ho:default}}/items';
  field.setSelectionRange(4, 4);
  field.dispatchEvent(new Event('input'));
  handleAutocompleteKeydown(
    new KeyboardEvent('keydown', { key: 'Enter' }),
    field
  );
  expect(field.value).toBe('{{host:default}}/items');
  expect(field.selectionStart).toBe(field.value.indexOf('/items'));
  expect(update).toHaveBeenLastCalledWith({
    url: '{{@env.host:default}}/items',
  });
  field.setRangeText(
    '/v1',
    field.selectionStart!,
    field.selectionStart!,
    'end'
  );
  field.dispatchEvent(new Event('input'));
  expect(update).toHaveBeenLastCalledWith({
    url: '{{@env.host:default}}/v1/items',
  });
});

it('masks the environment secret when hovering a highlighted password reference', () => {
  const field = document.createElement('input');
  field.type = 'password';
  field.value = '{{host}}';
  document.body.append(field);
  addVariableHighlighting(field, env, globals, folders);
  const highlight = document.querySelector('.variable-highlight')!;
  expect(highlight.textContent).toBe('{{host}}');
  highlight.dispatchEvent(new MouseEvent('mouseenter'));
  expect(document.querySelector('.variable-tooltip-value')?.textContent).toBe(
    '••••••'
  );
  expect(document.querySelector('.variable-tooltip-copy')).toBeNull();
});

it('masks a scoped secret in the body tooltip and dismisses it on leaving', () => {
  vi.useFakeTimers();
  try {
    const field = document.createElement('textarea');
    field.value = '{{@global.host}}';
    document.body.append(field);
    addVariableTooltips(field, env, globals, folders);
    field.dispatchEvent(new MouseEvent('mouseenter'));
    field.dispatchEvent(new MouseEvent('mousemove'));
    expect(document.querySelector('.variable-tooltip-value')?.textContent).toBe(
      '••••••'
    );
    field.dispatchEvent(new MouseEvent('mouseleave'));
    vi.runAllTimers();
    expect(document.querySelector('.variable-tooltip')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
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
