import { describe, expect, it } from 'vitest';
import {
  isRestbroExport,
  mapRestbroExport,
  mergeImportedGlobals,
} from '../restbro';
import { detectAndParse, generatePreview } from '../index';

describe('importers/restbro', () => {
  describe('isRestbroExport', () => {
    it('returns true for object with type restbro-export and collection', () => {
      expect(isRestbroExport({ type: 'restbro-export', collection: {} })).toBe(
        true
      );
    });

    it('returns true for object with type restbro-export and collections array', () => {
      expect(isRestbroExport({ type: 'restbro-export', collections: [] })).toBe(
        true
      );
    });

    it('returns true for legacy api-courier-export type (backward compat)', () => {
      expect(
        isRestbroExport({ type: 'api-courier-export', collection: {} })
      ).toBe(true);
      expect(
        isRestbroExport({ type: 'api-courier-export', collections: [] })
      ).toBe(true);
    });

    it('returns false for null or non-object', () => {
      expect(isRestbroExport(null)).toBe(false);
      expect(isRestbroExport(undefined)).toBe(false);
      expect(isRestbroExport('string')).toBe(false);
    });

    it('returns false when type is not restbro-export or api-courier-export', () => {
      expect(isRestbroExport({ type: 'postman', collection: {} })).toBe(false);
    });

    it('returns false when neither collection nor collections present', () => {
      expect(isRestbroExport({ type: 'restbro-export' })).toBe(false);
      expect(isRestbroExport({ type: 'api-courier-export' })).toBe(false);
    });
  });

  describe('mapRestbroExport', () => {
    it('produces rootFolder with children and environments', () => {
      const exportData = {
        type: 'restbro-export' as const,
        collections: [
          {
            id: 'f1',
            name: 'Folder',
            type: 'folder' as const,
            children: [
              {
                id: 'r1',
                name: 'Req',
                type: 'request' as const,
                request: {
                  id: 'req-1',
                  name: 'Req',
                  method: 'GET' as const,
                  url: 'https://x.com',
                  headers: {},
                },
                children: [],
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            ],
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
        environments: [
          { id: 'e1', name: 'Dev', variables: { baseUrl: 'http://localhost' } },
        ],
      };

      const result = mapRestbroExport(exportData);

      expect(result.rootFolder.type).toBe('folder');
      expect(result.rootFolder.name).toBe('Restbro Export');
      expect(result.rootFolder.children).toHaveLength(1);
      expect(result.rootFolder.children![0].name).toBe('Folder');
      expect(result.rootFolder.children![0].id).not.toBe('f1');
      expect(result.rootFolder.children![0].children).toHaveLength(1);
      expect(result.rootFolder.children![0].children![0].request?.id).not.toBe(
        'req-1'
      );

      expect(result.environments).toHaveLength(1);
      expect(result.environments[0].name).toBe('Dev');
      expect(result.environments[0].variables.baseUrl).toBe('http://localhost');
      expect(result.environments[0].id).not.toBe('e1');
    });

    it('supports legacy single collection shape', () => {
      const exportData = {
        type: 'restbro-export' as const,
        collection: {
          id: 'c1',
          name: 'My Collection',
          type: 'folder' as const,
          children: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        environments: [],
      };

      const result = mapRestbroExport(exportData);

      expect(result.rootFolder.children).toHaveLength(1);
      expect(result.rootFolder.children![0].name).toBe('My Collection');
    });

    it('passes through globals when present', () => {
      const exportData = {
        type: 'restbro-export' as const,
        collections: [],
        environments: [],
        globals: {
          variables: { token: 'secret' },
          variableDescriptions: { token: 'API key' },
        },
      };

      const result = mapRestbroExport(exportData);

      expect(result.globals).toEqual(exportData.globals);
    });
  });

  describe('detectAndParse + generatePreview (restbro-export)', () => {
    it('detects and parses restbro-export and produces preview with kind and globals', () => {
      const json = {
        type: 'restbro-export',
        version: '1.0',
        collections: [
          {
            id: 'f1',
            name: 'API',
            type: 'folder',
            children: [
              {
                id: 'r1',
                name: 'Get',
                type: 'request',
                request: {
                  id: 'req1',
                  name: 'Get',
                  method: 'GET',
                  url: 'https://api.example.com',
                  headers: {},
                },
                children: [],
              },
            ],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
        environments: [
          {
            id: 'e1',
            name: 'Production',
            variables: { host: 'https://prod.example.com' },
          },
        ],
        globals: { variables: { apiKey: 'xxx' } },
      };

      const importResult = detectAndParse(json);

      expect(importResult.kind).toBe('restbro-export');
      expect(importResult.name).toBe('Restbro Export');
      expect(importResult.rootFolder?.children).toHaveLength(1);
      expect(importResult.environments).toHaveLength(1);
      expect(importResult.globals?.variables?.apiKey).toBe('xxx');

      const preview = generatePreview(importResult);

      expect(preview.kind).toBe('restbro-export');
      expect(preview.summary.folders).toBe(1);
      expect(preview.summary.requests).toBe(1);
      expect(preview.summary.environments).toBe(1);
      expect(preview.globals?.variables?.apiKey).toBe('xxx');
    });

    it('restbro-export is preferred over Postman when both could match', () => {
      const json = {
        type: 'restbro-export',
        collection: {
          id: 'c1',
          name: 'Collection',
          type: 'folder',
          children: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        environments: [],
      };

      const result = detectAndParse(json);
      expect(result.kind).toBe('restbro-export');
    });

    it('detects legacy api-courier-export type (backward compat)', () => {
      const json = {
        type: 'api-courier-export',
        collection: {
          id: 'c1',
          name: 'Legacy Collection',
          type: 'folder',
          children: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        environments: [],
      };

      const result = detectAndParse(json);
      expect(result.kind).toBe('restbro-export');
    });
  });
});

it('remaps inheritance, rejects loops and ignores disk-only properties', () => {
  const parent = {
    id: 'p',
    name: 'Base',
    variables: {},
    sealedVariables: 'invalid',
  };
  const child = { id: 'c', name: 'Dev', variables: {}, parentId: 'p' };
  const data = {
    type: 'restbro-export' as const,
    collections: [],
    environments: [child, parent],
    globals: parent,
  };
  const result = mapRestbroExport(data);
  expect(result.environments[0].parentId).toBe(result.environments[1].id);
  expect(JSON.stringify(result)).not.toContain('sealedVariables');
  expect(() =>
    mapRestbroExport({
      ...data,
      environments: [child, { ...parent, parentId: 'c' }],
    })
  ).toThrow(/cycle/);
});

it('preserves existing global secrets during shared imports', () => {
  const current = {
    variables: { token: 'local' },
    variableSecrets: { token: true },
  };
  const incoming = {
    variables: { token: '', host: 'dev', extra: '' },
    variableSecrets: { token: true, extra: true },
  };
  expect(mergeImportedGlobals(current, incoming)).toEqual({
    variables: { token: 'local', host: 'dev', extra: '' },
    variableSecrets: { token: true, extra: true },
  });
  expect(current.variables).toEqual({ token: 'local' });
});
