import { expect, it } from 'vitest';
import {
  effectiveEnvironment,
  selectedEnvironment,
} from '../environment-values';
import {
  inspectReferences,
  renameWorkspace,
  requestReferences,
} from '../environment-usage';
import type { Environment, ApiRequest } from '../types';

const all: Environment[] = [
  {
    name: 'Base',
    id: 'b',
    variables: { url: 'base', token: 'example' },
    variableSecrets: { token: true },
  },
  {
    name: 'QA',
    id: 'q',
    variables: { url: 'qa' },
    parentId: 'b',
    defaultFor: ['folder'],
  },
  {
    name: 'Local',
    id: 'l',
    variables: { url: 'local' },
    parentId: 'q',
    variableDisabled: { url: true },
  },
];
it('inherits secrets, skips disabled overrides, and detects cycles and missing parents', () => {
  expect(effectiveEnvironment(all, 'l')).toMatchObject({
    variables: { url: 'qa', token: 'example' },
    variableSecrets: { token: true },
  });
  expect(() =>
    effectiveEnvironment([{ ...all[0], parentId: 'b' }], 'b')
  ).toThrow(/cycle/);
  expect(() => effectiveEnvironment([all[1]], 'q')).toThrow(/parent/);
});
it('applies a folder default unless the request has an explicit selection', () => {
  const state = {
    environments: all,
    collections: [{ id: 'r', parentId: 'folder' }],
  };
  expect(selectedEnvironment(state, 'r')?.id).toBe('q');
  expect(
    selectedEnvironment({ ...state, activeEnvironmentId: 'b' }, 'r')?.id
  ).toBe('b');
  expect(selectedEnvironment(state, 'r', '')).toBeUndefined();
});
const sample: ApiRequest = {
  name: 'Sample',
  id: 'req',
  method: 'POST',
  url: '{{url}}/{{@env.url:abc}}',
  headers: { k: '{{@folder.url}}' },
  body: { type: 'json', content: '{{@global.url}}' },
};
it('renames scoped references across tabs without touching other sources or losing fallback values', () => {
  const request = structuredClone(sample);
  const env = structuredClone(all);
  renameWorkspace(
    {
      tabs: [{ id: 't', name: 'test', isModified: false, request }],
      collections: [],
      save: () => {},
      open: () => {},
    },
    env,
    'env',
    'url',
    'baseUrl'
  );
  expect(request.url).toBe('{{baseUrl}}/{{@env.baseUrl:abc}}');
  expect(request.headers).toEqual(sample.headers);
  expect(request.body).toEqual(sample.body);
  expect(env[0].variables.baseUrl).toBe('base');
  expect(requestReferences(request)).toHaveLength(4);
});
it('reports circular and undefined references without resolving forever', () => {
  const rows = inspectReferences(sample, {
    envVars: { url: '{{nested}}', nested: '{{url}}' },
  });
  expect(rows.some((r) => r.problem === 'Circular reference')).toBe(true);
  expect(rows.some((r) => r.problem === 'Undefined')).toBe(true);
});

it('inherits the stricter safety setting and refuses to rewrite ambiguous references', () => {
  const env = structuredClone(all);
  env[0].protection = 'readonly';
  env[1].protection = 'confirm';
  expect(effectiveEnvironment(env, 'l')?.protection).toBe('readonly');
  const request = { ...sample, url: '{{url}}' };
  expect(() =>
    renameWorkspace(
      {
        tabs: [{ id: 't', name: 'test', isModified: false, request }],
        collections: [],
        save: () => {},
        open: () => {},
      },
      env,
      'env',
      'url',
      'host',
      [{ variables: { url: 'different' } }]
    )
  ).toThrow(/overlaps/);
  expect(request.url).toBe('{{url}}');
  expect(env[0].variables.url).toBe('base');
});
