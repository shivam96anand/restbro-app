import { cert, key } from './test-certificate';
import {
  dialog,
  ipcMain,
  safeStorage,
  type IpcMainInvokeEvent,
} from 'electron';
import { rootCertificates } from 'tls';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS as channels } from '../../../shared/ipc';
import type {
  CertificateFileKind,
  CertificateSelection,
  CertificateResult,
  CertificateSettings,
} from '../../../shared/types';
import { approvedPaths, FILE_ACCESS_DENIED_MESSAGE } from '../approved-paths';
import { clearHttpsAgentCache } from '../https-agent-cache';
import { ipcManager } from '../ipc-manager';
import { storeManager } from '../store-manager';

const { files, db, webContents } = vi.hoisted(() => ({
  files: new Map<string, Buffer>(),
  db: { json: '{}' },
  webContents: { mainFrame: {} },
}));

vi.mock('electron', async () => ({
  ...(await import('../../../__mocks__/electron')),
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn().mockResolvedValue(true),
    getSelectedStorageBackend: vi.fn().mockReturnValue('gnome_libsecret'),
    encryptStringAsync: vi
      .fn()
      .mockResolvedValue(Buffer.from('sealed-test-identity')),
  },
}));
vi.mock('../window-manager', () => ({
  windowManager: { getMainWindow: vi.fn().mockReturnValue({ webContents }) },
}));
vi.mock('../update-manager', () => ({ updateManager: {} }));
vi.mock('../ai-engine', () => ({ aiEngine: {} }));
vi.mock('../loadtest-engine', () => ({ loadTestEngine: { on: vi.fn() } }));
vi.mock('../https-agent-cache', () => ({
  clearHttpsAgentCache: vi.fn(),
  trustCounts: vi
    .fn()
    .mockReturnValue({ systemRootCount: 7, publicRootCount: 123 }),
}));

// Keep the real StoreManager, certificate parsing and IPC handlers. Only the
// filesystem, system keychain and unrelated app services are simulated.
vi.mock('fs', async (original) => ({
  ...(await original<typeof import('fs')>()),
  existsSync: (path: string): boolean => path.endsWith('database.json'),
  chmodSync: vi.fn(),
}));
vi.mock('fs/promises', async (original) => ({
  ...(await original<typeof import('fs/promises')>()),
  readFile: async (): Promise<string> => db.json,
  writeFile: async (_path: string, json: string): Promise<void> => {
    db.json = json;
  },
  open: vi.fn(async (path: string) => {
    const bytes = files.get(path);
    if (!bytes) throw new Error('Unable to read ' + path);
    return {
      stat: vi.fn().mockResolvedValue({
        isFile: vi.fn().mockReturnValue(true),
        size: bytes.length,
      }),
      readFile: vi.fn().mockResolvedValue(bytes),
      close: vi.fn(),
    };
  }),
}));

const event = { sender: webContents, senderFrame: webContents.mainFrame };

async function invoke(
  channel: string,
  input?: unknown,
  source = event
): Promise<unknown> {
  const handler = vi
    .mocked(ipcMain.handle)
    .mock.calls.find(([key]) => key === channel)?.[1];
  if (!handler) throw new Error('Missing handler for ' + channel);
  return handler(source as unknown as IpcMainInvokeEvent, input);
}

async function settings(
  channel: string = channels.CERTIFICATES_GET,
  input?: unknown
): Promise<CertificateSettings> {
  const result = (await invoke(channel, input)) as CertificateResult;
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

async function choose(
  kind: CertificateFileKind,
  path: string
): Promise<string> {
  vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
    canceled: false,
    filePaths: [path],
  });
  const picked = (await invoke(
    channels.CERTIFICATES_PICK_FILE,
    kind
  )) as CertificateSelection;
  expect(picked).toEqual({
    id: expect.any(String),
    name: path.split('/').pop(),
  });
  expect(JSON.stringify(picked)).not.toContain(path);
  return picked.id;
}

beforeEach(async () => {
  vi.clearAllMocks();
  files.clear();
  db.json = '{}';
  await storeManager.initialize();
  ipcManager.initialize();
});

afterEach(async () => {
  await storeManager.flush();
});

describe('certificate IPC', () => {
  it('restricts certificate operations to the main window and its main frame', async () => {
    for (const source of [
      { ...event, senderFrame: {} },
      { ...event, sender: { mainFrame: {} } },
    ]) {
      expect(
        await invoke(channels.CERTIFICATES_GET, undefined, source)
      ).toMatchObject({ ok: false });
      expect(
        await invoke(channels.CERTIFICATES_SYSTEM_TRUST, false, source)
      ).toMatchObject({ ok: false });
      await invoke(channels.CERTIFICATES_PICK_FILE, 'key', source).catch(
        () => null
      );
    }
    expect(dialog.showOpenDialog).not.toHaveBeenCalled();
    expect(clearHttpsAgentCache).not.toHaveBeenCalled();
    expect((await settings()).useSystemRoots).toBe(true);
  });

  it('enables bundled and system roots by default and persists only boolean system trust changes', async () => {
    expect(await settings()).toMatchObject({
      useSystemRoots: true,
      systemRootCount: 7,
      publicRootCount: 123,
    });
    expect(
      await invoke(channels.CERTIFICATES_SYSTEM_TRUST, 'false')
    ).toMatchObject({ ok: false });
    expect(
      await settings(channels.CERTIFICATES_SYSTEM_TRUST, false)
    ).toMatchObject({
      useSystemRoots: false,
      publicRootCount: 123,
    });
    expect(clearHttpsAgentCache).toHaveBeenCalledOnce();
    await storeManager.flush();
    await storeManager.initialize();
    expect((await settings()).useSystemRoots).toBe(false);
    expect(
      (await settings(channels.CERTIFICATES_SYSTEM_TRUST, true)).useSystemRoots
    ).toBe(true);
  });

  it('isolates certificate picker approvals from general file IPC and other certificate kinds', async () => {
    const path = '/test/private.key';
    files.set(path, Buffer.from(rootCertificates[0]));
    const fileId = await choose('key', path);
    expect(approvedPaths.hasFile(path)).toBe(false);
    expect(approvedPaths.hasFolder('/test')).toBe(false);
    for (const channel of [
      channels.FILE_READ_CONTENT,
      channels.FILE_READ_BINARY,
    ]) {
      await expect(invoke(channel, path)).rejects.toThrow(
        FILE_ACCESS_DENIED_MESSAGE
      );
    }
    expect(
      await invoke(channels.CERTIFICATES_IMPORT_CA, { fileId })
    ).toMatchObject({ ok: false });
    const general = '/other/general.pem';
    files.set(general, Buffer.from(rootCertificates[0]));
    approvedPaths.approveFile(general);
    expect(
      await invoke(channels.CERTIFICATES_IMPORT_CA, { fileId: general })
    ).toMatchObject({ ok: false });
    expect(storeManager.getCertificateStore().authorities).toEqual([]);
  });

  it('deduplicates CA bundles, hides material, invalidates stale selections and removes by id', async () => {
    const path = '/ca/bundle.pem';
    files.set(
      path,
      Buffer.from([rootCertificates[0], rootCertificates[0]].join('\n'))
    );
    const fileId = await choose('ca', path);
    const { authorities } = await settings(channels.CERTIFICATES_IMPORT_CA, {
      fileId,
    });
    expect(authorities).toHaveLength(1);
    expect(authorities[0].fingerprint).toBeTruthy();
    expect(authorities[0]).not.toHaveProperty('pem');
    expect(storeManager.getCertificateStore().authorities[0].pem).toContain(
      'BEGIN CERTIFICATE'
    );
    const removed = await settings(
      channels.CERTIFICATES_REMOVE,
      authorities[0].id
    );
    expect(removed.authorities).toEqual([]);
    expect(
      await invoke(channels.CERTIFICATES_IMPORT_CA, { fileId })
    ).toMatchObject({ ok: false });
    expect(clearHttpsAgentCache).toHaveBeenCalledTimes(2);
  });

  it('returns a safe error without echoing file paths or credentials', async () => {
    const path = '/sensitive/missing.jks';
    const fileId = await choose('jks', path);
    const result = await invoke(channels.CERTIFICATES_ADD_CLIENT, {
      format: 'jks',
      fileId,
      host: 'api.example.test',
      port: 443,
      passphrase: 'sensitive-password',
    });
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).not.toContain('sensitive');
    expect(clearHttpsAgentCache).not.toHaveBeenCalled();
  });

  it('keeps sealed client certificates out of STORE_GET and rejects replacement via STORE_SET across reloads', async () => {
    files.set('/client/client.pem', cert);
    files.set('/client/client.key', key);
    const input = {
      fileId: await choose('pem', '/client/client.pem'),
      keyId: await choose('key', '/client/client.key'),
      format: 'pem',
      host: 'API.example.test',
      port: 8443,
      passphrase: 'test-passphrase',
    };
    vi.mocked(safeStorage.encryptStringAsync).mockRejectedValueOnce(
      new Error('test-passphrase')
    );
    const failed = await invoke(channels.CERTIFICATES_ADD_CLIENT, input);
    expect(failed).toMatchObject({ ok: false });
    expect(JSON.stringify(failed)).not.toContain(input.passphrase);
    expect(storeManager.getCertificateStore().clients).toHaveLength(0);
    const { clients } = await settings(channels.CERTIFICATES_ADD_CLIENT, input);
    expect(safeStorage.encryptStringAsync).toHaveBeenCalledTimes(2);
    expect(clients).toHaveLength(1);
    expect(clients[0]).toMatchObject({
      host: 'api.example.test',
      port: 8443,
      format: 'pem',
    });
    expect(clients[0]).not.toHaveProperty('sealed');
    expect(await invoke(channels.STORE_GET)).not.toHaveProperty(
      'certificateStore'
    );
    await invoke(channels.STORE_SET, {
      globals: { variables: { example: 'changed' } },
      certificateStore: { useSystemRoots: false, clients: [], authorities: [] },
    });
    await storeManager.flush();
    expect(db.json.includes('PRIVATE KEY')).toBe(false);
    expect(db.json.includes(input.passphrase)).toBe(false);
    const sealed = storeManager.getCertificateStore().clients[0].sealed;
    expect(sealed).toBeTruthy();
    expect(JSON.stringify(clients)).not.toContain(sealed);
    await storeManager.initialize();
    expect(storeManager.getCertificateStore().clients[0].sealed).toBe(sealed);
    expect(await settings()).toMatchObject({ clients, useSystemRoots: true });
    const general = await invoke(channels.STORE_GET);
    expect(general).not.toHaveProperty('certificateStore');
    expect(general).toMatchObject({
      globals: { variables: { example: 'changed' } },
    });
    expect(
      (await settings(channels.CERTIFICATES_REMOVE, clients[0].id)).clients
    ).toEqual([]);
  });
});
