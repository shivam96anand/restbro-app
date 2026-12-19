import { describe, expect, it, vi, beforeEach } from 'vitest';

// Mock electron before import
vi.mock('electron', async () => import('../../../__mocks__/electron'));

// Mock fs (sync functions used by store-manager)
vi.mock('fs', () => ({
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  readdirSync: vi.fn().mockReturnValue([]),
  unlinkSync: vi.fn(),
  chmodSync: vi.fn(),
}));

// Mock fs/promises
vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
  writeFile: vi.fn().mockResolvedValue(undefined),
}));

import { existsSync, readdirSync, chmodSync } from 'fs';
import { readFile, writeFile } from 'fs/promises';
import { storeManager } from '../store-manager';
import { ApiResponse, HistoryItem } from '../../../shared/types';

describe('store-manager.ts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('initialize', () => {
    it('loads and parses existing valid JSON', async () => {
      const existingState = {
        collections: [{ id: 'c1', name: 'Test' }],
        openTabs: [],
        history: [],
        environments: [],
      };

      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue(JSON.stringify(existingState));
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      const state = storeManager.getState();
      expect(state.collections).toEqual([{ id: 'c1', name: 'Test' }]);
    });

    it('writes the database with owner-only permissions', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      expect(writeFile).toHaveBeenCalledWith(
        expect.stringContaining('database.json'),
        expect.any(String),
        expect.objectContaining({ mode: 0o600 })
      );
    });

    it('tightens permissions on a pre-existing database and backups', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readdirSync).mockReturnValue([
        'database-backup-20250101-000000.json',
      ] as unknown as ReturnType<typeof readdirSync>);
      vi.mocked(readFile).mockResolvedValue('{}');
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      expect(chmodSync).toHaveBeenCalledWith(
        expect.stringContaining('database.json'),
        0o600
      );
      expect(chmodSync).toHaveBeenCalledWith(
        expect.stringContaining('backups'),
        0o700
      );
      expect(chmodSync).toHaveBeenCalledWith(
        expect.stringContaining('database-backup-20250101-000000.json'),
        0o600
      );
    });

    it('starts up even when chmod is unsupported', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);
      vi.mocked(chmodSync).mockImplementationOnce(() => {
        throw new Error('EPERM');
      });

      await expect(storeManager.initialize()).resolves.toBeUndefined();
    });

    it('uses default state when database file does not exist', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      const state = storeManager.getState();
      // Fresh install seeds default Mocks folder with 2 requests
      expect(state.collections).toHaveLength(3);
      expect(state.collections[0].name).toBe('Mocks');
      expect(state.collections[0].type).toBe('folder');
      expect(state.collections[1].name).toBe('Small');
      expect(state.collections[1].request?.url).toBe(
        'https://jsonplaceholder.typicode.com/posts/1'
      );
      expect(state.collections[2].name).toBe('Big');
      expect(state.collections[2].request?.url).toBe(
        'https://jsonplaceholder.typicode.com/posts'
      );
      expect(state.hasSeededDefaults).toBe(true);
      expect(state.openTabs).toEqual([]);
      expect(state.history).toEqual([]);
      expect(state.environments).toEqual([]);
    });

    it('handles corrupted JSON file gracefully (falls back to defaultState)', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue('not valid json {{{');
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      const state = storeManager.getState();
      // Falls back to default state which seeds Mocks folder
      expect(state.collections).toHaveLength(3);
      expect(state.hasSeededDefaults).toBe(true);
    });

    it('merges loaded data into defaultState (missing keys get defaults)', async () => {
      const partialState = {
        collections: [{ id: 'c1', name: 'Col' }],
      };

      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue(JSON.stringify(partialState));
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      const state = storeManager.getState();
      expect(state.collections).toEqual([{ id: 'c1', name: 'Col' }]);
      expect(state.environments).toEqual([]);
      expect(state.history).toEqual([]);
      expect(state.globals).toEqual({ variables: {} });
      expect(state.hasCompletedThemeOnboarding).toBe(false);
    });

    it('writes to file after initialization to persist migrations', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      expect(writeFile).toHaveBeenCalled();
    });
  });

  describe('getState', () => {
    it('returns current in-memory state', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      const state = storeManager.getState();
      expect(state).toBeDefined();
      // Fresh install seeds default Mocks folder
      expect(state.collections).toHaveLength(3);
    });
  });

  describe('setState', () => {
    it('merges updates into state (partial update)', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      storeManager.setState({
        environments: [{ id: 'e1', name: 'Staging', variables: {} }],
      });

      const state = storeManager.getState();
      expect(state.environments).toEqual([
        { id: 'e1', name: 'Staging', variables: {} },
      ]);
    });

    it('preserves complete large tab responses', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      const largeBody = 'x'.repeat(6_000_000);
      storeManager.setState({
        openTabs: [
          {
            id: 'tab1',
            name: 'Test',
            request: {
              id: 'r1',
              name: 'R1',
              method: 'GET',
              url: '/',
              headers: [],
            },
            response: {
              status: 200,
              statusText: 'OK',
              headers: {},
              body: largeBody,
              time: 100,
              size: 6000000,
              timestamp: Date.now(),
            },
            isModified: false,
          },
        ],
      });

      const state = storeManager.getState();
      expect(state.openTabs[0].response!.body).toBe(largeBody);
    });

    it('sanitizes history responses: preserves normal-sized response body', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      storeManager.setState({
        history: [
          {
            id: 'h1',
            request: {
              id: 'r1',
              name: 'R1',
              method: 'GET',
              url: '/',
              headers: [],
            },
            response: {
              status: 200,
              statusText: 'OK',
              headers: {},
              body: 'some response body',
              time: 50,
              size: 100,
              timestamp: Date.now(),
            },
            timestamp: new Date(),
          },
        ],
      });

      const state = storeManager.getState();
      expect(state.history[0].response.body).toBe('some response body');
    });

    it('preserves history bodies exceeding the former per-item cap', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      const largeBody = 'x'.repeat(5_000_001);
      storeManager.setState({
        history: [
          {
            id: 'h2',
            request: {
              id: 'r2',
              name: 'R2',
              method: 'GET',
              url: '/',
              headers: [],
            },
            response: {
              status: 200,
              statusText: 'OK',
              headers: {},
              body: largeBody,
              time: 50,
              size: largeBody.length,
              timestamp: Date.now(),
            },
            timestamp: new Date(),
          },
        ],
      });

      const state = storeManager.getState();
      expect(state.history[0].response.body).toBe(largeBody);
    });
  });

  describe('flush', () => {
    it('round-trips the latest 100 full responses and large tab bodies through JSON', async () => {
      const largeBody = 'x'.repeat(6_000_000);
      const response: ApiResponse = {
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'text/plain' },
        body: largeBody,
        time: 50,
        size: largeBody.length,
        timestamp: Date.now(),
      };
      // Four large bodies exceed both former persistence limits.
      const history: HistoryItem[] = Array.from({ length: 101 }, (_, i) => ({
        id: `h-${i}`,
        request: {
          id: `r-${i}`,
          name: `R${i}`,
          method: 'GET',
          url: '/',
          headers: {},
        },
        response: { ...response, body: i < 4 ? largeBody : `body-${i}` },
        timestamp: new Date(2026, 0, 1, 0, 0, 101 - i),
      }));
      const openTabs = [
        {
          id: 'tab1',
          name: 'Test',
          request: history[0].request,
          response,
          restResponse: response,
          soapResponse: response,
          isModified: false,
        },
      ];

      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue(
        JSON.stringify({ history, openTabs })
      );
      await storeManager.initialize();
      expect(storeManager.getState().history).toHaveLength(100);

      storeManager.setState({ history, openTabs });
      await storeManager.flush();
      const savedJson = vi.mocked(writeFile).mock.calls.at(-1)![1] as string;

      vi.mocked(readFile).mockResolvedValue(savedJson);
      await storeManager.initialize();

      const restored = storeManager.getState();
      expect(restored.history).toHaveLength(100);
      expect(restored.history[0].id).toBe('h-0');
      expect(restored.history[99].id).toBe('h-99');
      restored.history.forEach((item, i) => {
        expect(item.response).toEqual(history[i].response);
      });
      expect(restored.openTabs[0].response).toEqual(response);
      expect(restored.openTabs[0].restResponse).toEqual(response);
      expect(restored.openTabs[0].soapResponse).toEqual(response);
    });

    it('reports a failed final draft flush and permits retry', async () => {
      vi.mocked(writeFile).mockRejectedValueOnce(new Error('Disk full'));
      await expect(storeManager.flush(true)).rejects.toThrow('Disk full');
      vi.mocked(writeFile).mockResolvedValueOnce(undefined);
      await expect(storeManager.flush(true)).resolves.toBeUndefined();
    });

    it('writes immediately without waiting for debounce', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      vi.mocked(writeFile).mockClear();

      storeManager.setState({ environments: [] });
      await storeManager.flush();

      expect(writeFile).toHaveBeenCalled();
    });
  });

  describe('migrations / backward-compat', () => {
    it('keeps complete JSON Compare drafts and preserves warnings from older saves', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue(
        JSON.stringify({
          jsonCompareUIState: { leftJson: '{"old":', leftTruncated: true },
        })
      );
      await storeManager.initialize();
      const loaded = storeManager.getState().jsonCompareUIState!;
      expect(loaded.leftTruncated).toBe(true);
      const leftJson = JSON.stringify({ text: 'x'.repeat(350_000) });
      const rightJson = JSON.stringify({ text: 'x'.repeat(350_000) + ' end' });
      storeManager.setState({
        jsonCompareUIState: {
          ...loaded,
          leftJson,
          rightJson,
          leftTruncated: false,
        },
      });
      await storeManager.flush();
      vi.mocked(readFile).mockResolvedValue(
        vi.mocked(writeFile).mock.calls.at(-1)![1] as string
      );
      await storeManager.initialize();
      expect(storeManager.getState().jsonCompareUIState).toMatchObject({
        leftJson,
        rightJson,
        leftTruncated: false,
      });
    });

    it('enables unordered arrays once on upgrade and keeps later preferences on restart', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue(
        JSON.stringify({
          jsonCompareUIState: {
            leftJson: '[1,2]',
            rightJson: '[2,1]',
            options: { ignoreArrayOrder: false, caseInsensitive: true },
          },
        })
      );
      await storeManager.initialize();
      const upgraded = storeManager.getState().jsonCompareUIState!;
      expect(upgraded).toMatchObject({
        leftJson: '[1,2]',
        rightJson: '[2,1]',
        arrayOrderDefaultApplied: true,
        options: { ignoreArrayOrder: true, caseInsensitive: true },
      });

      storeManager.setState({
        jsonCompareUIState: {
          ...upgraded,
          differencesPercent: 65,
          options: { ...upgraded.options, ignoreArrayOrder: false },
        },
      });
      await storeManager.flush();
      vi.mocked(readFile).mockResolvedValue(
        vi.mocked(writeFile).mock.calls.at(-1)![1] as string
      );
      await storeManager.initialize();
      expect(storeManager.getState().jsonCompareUIState).toMatchObject({
        differencesPercent: 65,
        options: { ignoreArrayOrder: false, caseInsensitive: true },
      });
    });

    it('file missing environments key gets default empty array', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue(
        JSON.stringify({ collections: [] })
      );
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      expect(storeManager.getState().environments).toEqual([]);
    });

    it('file missing globals key gets default globals', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue(
        JSON.stringify({ collections: [] })
      );
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      expect(storeManager.getState().globals).toEqual({ variables: {} });
    });

    it('file missing mockServers key gets default mockServers state', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue(
        JSON.stringify({ collections: [] })
      );
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      expect(storeManager.getState().mockServers).toEqual({ servers: [] });
    });

    it('existing data is preserved after merge', async () => {
      const existing = {
        collections: [{ id: 'c1', name: 'Col' }],
        environments: [{ id: 'e1', name: 'Prod', variables: { base: 'url' } }],
        globals: { variables: { key: 'val' } },
        hasCompletedThemeOnboarding: true,
      };

      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue(JSON.stringify(existing));
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      const state = storeManager.getState();
      expect(state.collections).toEqual([{ id: 'c1', name: 'Col' }]);
      expect(state.environments).toEqual([
        { id: 'e1', name: 'Prod', variables: { base: 'url' } },
      ]);
      expect(state.globals).toEqual({ variables: { key: 'val' } });
      expect(state.hasCompletedThemeOnboarding).toBe(true);
    });

    it('replaces legacy navOrder with default', async () => {
      const legacyNavOrder = [
        'api',
        'json-viewer',
        'json-compare',
        'notepad',
        'load-testing',
        'mock-server',
        'ask-ai',
      ];
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue(
        JSON.stringify({ navOrder: legacyNavOrder })
      );
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      const state = storeManager.getState();
      expect(state.navOrder[0]).toBe('notepad');
    });

    it('strips the removed json-viewer tab from a persisted navOrder', async () => {
      const persisted = [
        'api',
        'json-viewer',
        'notepad',
        'json-compare',
        'load-testing',
        'mock-server',
        'ask-ai',
      ];
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readFile).mockResolvedValue(
        JSON.stringify({ navOrder: persisted })
      );
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      const state = storeManager.getState();
      expect(state.navOrder).not.toContain('json-viewer');
      // A custom (non-legacy) order is otherwise preserved.
      expect(state.navOrder).toEqual([
        'api',
        'notepad',
        'json-compare',
        'load-testing',
        'mock-server',
        'ask-ai',
      ]);
    });
  });

  describe('backup operations', () => {
    it('listBackups returns empty array when backup dir does not exist', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);

      await storeManager.initialize();

      // Override existsSync for backup dir check
      vi.mocked(existsSync).mockReturnValue(false);
      const backups = storeManager.listBackups();
      expect(backups).toEqual([]);
    });

    it('listBackups returns sorted backups (newest first)', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);
      await storeManager.initialize();

      // Now set up for listBackups call
      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readdirSync).mockReturnValue([
        'database-backup-20240101-120000.json' as any,
        'database-backup-20240103-120000.json' as any,
        'database-backup-20240102-120000.json' as any,
      ]);

      const backups = storeManager.listBackups();
      expect(backups.length).toBe(3);
      expect(backups[0].filename).toBe('database-backup-20240103-120000.json');
      expect(backups[1].filename).toBe('database-backup-20240102-120000.json');
      expect(backups[2].filename).toBe('database-backup-20240101-120000.json');
    });

    it('listBackups respects the limit parameter', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);
      await storeManager.initialize();

      vi.mocked(existsSync).mockReturnValue(true);
      vi.mocked(readdirSync).mockReturnValue([
        'database-backup-20240101-120000.json' as any,
        'database-backup-20240102-120000.json' as any,
        'database-backup-20240103-120000.json' as any,
      ]);

      const backups = storeManager.listBackups(2);
      expect(backups.length).toBe(2);
    });

    it('restoreBackup throws when backup file does not exist', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      vi.mocked(writeFile).mockResolvedValue(undefined);
      await storeManager.initialize();

      vi.mocked(existsSync).mockReturnValue(false);

      await expect(
        storeManager.restoreBackup('some-backup.json')
      ).rejects.toThrow('Backup file not found');
    });
  });
});
