import { describe, expect, it } from 'vitest';
import { resolveTemplate, resolveBodyVariables } from '../template-variables';
import {
  buildFolderVars,
  scanUnresolvedVars,
} from '../../main/modules/variables';

const sources = {
  requestVars: { key: 'local' },
  envVars: { key: 'environment' },
  folderVars: buildFolderVars('request', [
    {
      id: 'parent',
      type: 'folder',
      variables: { key: 'parent', inherited: 'inherited' },
    },
    {
      id: 'child',
      parentId: 'parent',
      type: 'folder',
      variables: { key: 'folder' },
    },
    { id: 'request', type: 'request', parentId: 'child' },
  ]),
  globalVars: {
    key: 'global',
    empty: '',
    'key.with-dash': 'dotted',
    nested: '{{@folder.inherited}}',
  },
};

describe('source-specific placeholders', () => {
  it('separates all three sources and preserves automatic and legacy dotted-name lookup', () => {
    expect(
      resolveTemplate(
        '{{key}}|{{@env.key}}|{{@folder.key}}|{{@global.key}}',
        sources
      )
    ).toBe('local|environment|folder|global');
    expect(
      resolveTemplate('{{@global.key.with-dash}}|{{key.with-dash}}', sources)
    ).toBe('dotted|dotted');
    expect(
      resolveTemplate('{{@global.nested}}|{{@global.empty:fallback}}', sources)
    ).toBe('inherited|');
  });
  it('handles missing sources, defaults, cycles, and inherited object properties', () => {
    expect(resolveTemplate('{{@folder.empty:default}}', sources)).toBe(
      'default'
    );
    expect(
      scanUnresolvedVars(
        '{{@folder.empty}} {{@env.uuid}} {{@global.constructor}}',
        sources
      )
    ).toEqual(['@folder.empty', '@env.uuid', '@global.constructor']);
    expect(
      resolveTemplate('{{@env.key}}', { globalVars: { key: 'wrong' } })
    ).toBe('{{@env.key}}');
    expect(
      resolveTemplate('{{@global.key}}', {
        globalVars: { key: '{{@global.key}}' },
      })
    ).toBe('{{@global.key}}');
  });
  it('resolves multipart names and text while preserving the selected file path', () => {
    const body = resolveBodyVariables(
      {
        type: 'form-data',
        content: '',
        formDataFields: [
          {
            key: '{{@env.key}}',
            value: '{{@folder.key}}',
            enabled: true,
            type: 'text',
          },
          {
            key: '{{@global.key}}',
            value: '/tmp/{{key}}.csv',
            enabled: true,
            type: 'file',
          },
        ],
      },
      (s) => resolveTemplate(s, sources)
    );
    expect(body?.formDataFields?.map((f) => [f.key, f.value])).toEqual([
      ['environment', 'folder'],
      ['global', '/tmp/{{key}}.csv'],
    ]);
  });
});
