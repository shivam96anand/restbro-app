import { describe, expect, it, vi, beforeEach } from 'vitest';

// Mock electron before import
vi.mock('electron', async () => import('../../../__mocks__/electron'));

// In-memory disk shared by the sync and promise fs mocks.
const files = vi.hoisted(() => new Map<string, string>());
const missing = vi.hoisted(
  () => (path: string) =>
    Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' })
);
const text = vi.hoisted(
  () => (data: unknown) =>
    typeof data === 'string' ? data : Buffer.from(data as Uint8Array).toString()
);

vi.mock('fs', () => ({
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn((path: string, data: unknown) =>
    files.set(path, text(data))
  ),
  readdirSync: vi.fn().mockReturnValue([]),
  readFileSync: vi.fn((path: string) => {
    if (!files.has(path)) throw missing(path);
    return files.get(path);
  }),
  unlinkSync: vi.fn(),
  chmodSync: vi.fn(),
}));

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (path: string) => {
    if (!files.has(path)) throw missing(path);
    return files.get(path);
  }),
  writeFile: vi.fn(async (path: string, data: unknown) => {
    files.set(path, text(data));
  }),
  rename: vi.fn(async (from: string, to: string) => {
    if (!files.has(from)) throw missing(from);
    files.set(to, files.get(from)!);
    files.delete(from);
  }),
  unlink: vi.fn(async (path: string) => {
    files.delete(path);
  }),
  mkdir: vi.fn(async () => undefined),
  open: vi.fn(async (path: string) => {
    files.set(path, '');
    return {
      write: async (chunk: string) => {
        files.set(path, files.get(path)! + chunk);
      },
      close: async () => undefined,
    };
  }),
  readdir: vi.fn(async () => []),
  stat: vi.fn(),
}));

import { existsSync, readdirSync, chmodSync } from 'fs';
import { rename, writeFile } from 'fs/promises';
import { storeManager } from '../store-manager';
import { ApiResponse, HistoryItem } from '../../../shared/types';

const USER_DATA = '/tmp/test-userData';
const DB_PATH = `${USER_DATA}/database.json`;
const segment = (key: string) => `${USER_DATA}/store/${key}.json`;
const seedDatabase = (json: string) => files.set(DB_PATH, json);
const readJson = (path: string) => JSON.parse(files.get(path)!);
const bodyPath = (ref: string) => `${USER_DATA}/response-bodies/${ref}.body`;
const historyEntry = (i: number, body: string): HistoryItem => ({
  id: `h-${i}`,
  request: {
    id: `r-${i}`,
    name: `R${i}`,
    method: 'GET',
    url: '/',
    headers: {},
  },
  response: {
    status: 200,
    statusText: 'OK',
    headers: {},
    body,
    time: 50,
    size: body.length,
    timestamp: 1_700_000_000_000 - i,
  },
  timestamp: new Date(2026, 0, 1, 0, 0, 101 - i),
});
/** Files written (by final path) since the write mocks were last cleared. */
const writtenFiles = () =>
  vi
    .mocked(rename)
    .mock.calls.map(([, to]) => to as string)
    .filter((to) => !to.includes('.corrupt-'));

describe('store-manager.ts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    files.clear();
    vi.mocked(readdirSync).mockReturnValue([]);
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
      seedDatabase(JSON.stringify(existingState));

      await storeManager.initialize();

      const state = storeManager.getState();
      expect(state.collections).toEqual([{ id: 'c1', name: 'Test' }]);
    });

    it('writes the database with owner-only permissions', async () => {
      vi.mocked(existsSync).mockReturnValue(false);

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
      seedDatabase('{}');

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
      vi.mocked(chmodSync).mockImplementationOnce(() => {
        throw new Error('EPERM');
      });

      await expect(storeManager.initialize()).resolves.toBeUndefined();
    });

    it('uses default state when database file does not exist', async () => {
      vi.mocked(existsSync).mockReturnValue(false);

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
      expect(storeManager.getHistory()).toEqual([]);
      expect(state.environments).toEqual([]);
    });

    it('sets an unreadable database aside instead of overwriting it', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      seedDatabase('not valid json {{{');

      await storeManager.initialize();

      const state = storeManager.getState();
      // Falls back to default state which seeds Mocks folder
      expect(state.collections).toHaveLength(3);
      expect(state.hasSeededDefaults).toBe(true);
      const kept = [...files.keys()].find((path) =>
        path.startsWith(`${DB_PATH}.corrupt-`)
      );
      expect(files.get(kept!)).toBe('not valid json {{{');
    });

    it('merges loaded data into defaultState (missing keys get defaults)', async () => {
      const partialState = {
        collections: [{ id: 'c1', name: 'Col' }],
      };

      vi.mocked(existsSync).mockReturnValue(true);
      seedDatabase(JSON.stringify(partialState));

      await storeManager.initialize();

      const state = storeManager.getState();
      expect(state.collections).toEqual([{ id: 'c1', name: 'Col' }]);
      expect(state.environments).toEqual([]);
      expect(storeManager.getHistory()).toEqual([]);
      expect(state.globals).toEqual({ variables: {} });
      expect(state.hasCompletedThemeOnboarding).toBe(false);
    });

    it('writes to file after initialization to persist migrations', async () => {
      vi.mocked(existsSync).mockReturnValue(false);

      await storeManager.initialize();

      expect(writeFile).toHaveBeenCalled();
    });
  });

  describe('getState', () => {
    it('returns current in-memory state', async () => {
      vi.mocked(existsSync).mockReturnValue(false);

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

    it('keeps history out of generic updates and the state snapshot', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      await storeManager.initialize();
      const entry = historyEntry(0, 'small body');

      storeManager.setState({ history: [entry] });
      expect(storeManager.getHistory()).toEqual([]);

      storeManager.setHistory([entry]);
      expect(storeManager.getHistory()[0].response.body).toBe('small body');
      expect('history' in storeManager.getState()).toBe(false);
    });

    it('rewrites only the files whose data changed', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      await storeManager.initialize();

      vi.mocked(rename).mockClear();
      storeManager.setState({ environments: [] });
      await storeManager.flush();
      expect(writtenFiles()).toEqual([DB_PATH]);
      // Saves that leave collections out keep them in the core file.
      expect(readJson(DB_PATH).collections).toHaveLength(3);

      vi.mocked(rename).mockClear();
      storeManager.setState({
        notepad: { tabs: [], untitledCounter: 2 },
      });
      storeManager.setHistory([historyEntry(0, 'body')]);
      await storeManager.flush();
      expect(writtenFiles().sort()).toEqual(
        [segment('history'), segment('notepad')].sort()
      );
      expect(readJson(DB_PATH)).not.toHaveProperty('notepad');
      expect(readJson(segment('notepad'))).toEqual({
        tabs: [],
        untitledCounter: 2,
      });
    });
  });

  describe('response body migration', () => {
    it('moves large history and tab bodies out of a legacy database', async () => {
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
      const history = Array.from({ length: 101 }, (_, i) =>
        historyEntry(i, i < 4 ? largeBody : `body-${i}`)
      );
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
      seedDatabase(
        JSON.stringify({ history, openTabs, notepad: { tabs: [] } })
      );

      await storeManager.initialize();

      // The core file no longer carries history, segments or large bodies.
      const core = files.get(DB_PATH)!;
      expect(core.length).toBeLessThan(100_000);
      expect(JSON.parse(core)).not.toHaveProperty('history');
      expect(JSON.parse(core)).not.toHaveProperty('notepad');
      expect(readJson(segment('notepad'))).toEqual({ tabs: [] });

      const assertDetached = (stored?: ApiResponse) => {
        expect(stored?.body).toBe('');
        expect(files.get(bodyPath(stored!.bodyRef!))).toBe(largeBody);
      };
      const persisted = readJson(segment('history')) as HistoryItem[];
      expect(persisted).toHaveLength(100);
      expect(persisted.map((item) => item.id)).toEqual(
        history.slice(0, 100).map((item) => item.id)
      );
      persisted.slice(0, 4).forEach((item) => assertDetached(item.response));
      expect(persisted[4].response.body).toBe('body-4');
      const tab = storeManager.getState().openTabs[0];
      [tab.response, tab.restResponse, tab.soapResponse].forEach(
        assertDetached
      );

      // A restart reads the segments back without migrating again.
      vi.mocked(rename).mockClear();
      await storeManager.initialize();
      expect(storeManager.getHistory()).toEqual(persisted);
      expect(writtenFiles()).toEqual([DB_PATH]);
    });

    it('lists bodies referenced by snapshots so cleanup keeps them', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      const entry = historyEntry(0, 'y'.repeat(20_000));
      seedDatabase(JSON.stringify({ history: [entry] }));
      await storeManager.initialize();
      const ref = storeManager.getHistory()[0].response.bodyRef!;

      storeManager.createSnapshot();
      const backup = [...files.keys()].find((path) =>
        /backups\/database-backup-[\d-]+\.json$/.test(path)
      )!;
      vi.mocked(readdirSync).mockReturnValue([
        backup.split('/').pop() as never,
      ]);

      expect(JSON.parse(files.get(backup)!).history[0].response).toEqual(
        expect.objectContaining({ body: '', bodyRef: ref })
      );
      expect(await storeManager.listBackupBodyRefs()).toEqual(new Set([ref]));
    });
  });

  describe('flush', () => {
    it('reports a failed final draft flush and permits retry', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
      await storeManager.initialize();
      storeManager.setState({ environments: [] });
      vi.mocked(writeFile).mockRejectedValueOnce(new Error('Disk full'));
      await expect(storeManager.flush(true)).rejects.toThrow('Disk full');
      // The failed write leaves no partial file behind.
      expect([...files.keys()].some((path) => path.endsWith('.tmp'))).toBe(
        false
      );
      await expect(storeManager.flush(true)).resolves.toBeUndefined();
      expect(readJson(DB_PATH).environments).toEqual([]);
    });

    it('writes immediately without waiting for debounce', async () => {
      vi.mocked(existsSync).mockReturnValue(false);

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
      seedDatabase(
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
      // Restart from what was written to disk.
      await storeManager.initialize();
      expect(storeManager.getState().jsonCompareUIState).toMatchObject({
        leftJson,
        rightJson,
        leftTruncated: false,
      });
    });

    it('enables unordered arrays once on upgrade and keeps later preferences on restart', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      seedDatabase(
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
      // Restart from what was written to disk.
      await storeManager.initialize();
      expect(storeManager.getState().jsonCompareUIState).toMatchObject({
        differencesPercent: 65,
        options: { ignoreArrayOrder: false, caseInsensitive: true },
      });
    });

    it('file missing environments key gets default empty array', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      seedDatabase(JSON.stringify({ collections: [] }));

      await storeManager.initialize();

      expect(storeManager.getState().environments).toEqual([]);
    });

    it('file missing globals key gets default globals', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      seedDatabase(JSON.stringify({ collections: [] }));

      await storeManager.initialize();

      expect(storeManager.getState().globals).toEqual({ variables: {} });
    });

    it('file missing mockServers key gets default mockServers state', async () => {
      vi.mocked(existsSync).mockReturnValue(true);
      seedDatabase(JSON.stringify({ collections: [] }));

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
      seedDatabase(JSON.stringify(existing));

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
      seedDatabase(JSON.stringify({ navOrder: legacyNavOrder }));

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
      seedDatabase(JSON.stringify({ navOrder: persisted }));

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

      await storeManager.initialize();

      // Override existsSync for backup dir check
      vi.mocked(existsSync).mockReturnValue(false);
      const backups = storeManager.listBackups();
      expect(backups).toEqual([]);
    });

    it('listBackups returns sorted backups (newest first)', async () => {
      vi.mocked(existsSync).mockReturnValue(false);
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
      await storeManager.initialize();

      vi.mocked(existsSync).mockReturnValue(false);

      await expect(
        storeManager.restoreBackup('some-backup.json')
      ).rejects.toThrow('Backup file not found');
    });
  });
});
