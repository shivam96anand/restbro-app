import { beforeEach, expect, it, vi } from 'vitest';
import { importVault, vaultCommand } from '../environment-ipc';
import { dialog } from 'electron';
import { storeManager } from '../store-manager';
import type { VaultImport } from '../../../shared/types';

const { exec } = vi.hoisted(() => ({ exec: vi.fn() }));
vi.mock('child_process', () => ({ execFile: exec }));
vi.mock('fs', () => ({ existsSync: (): boolean => true }));
vi.mock('electron', () => ({ dialog: { showMessageBox: vi.fn() } }));
vi.mock('../store-manager', () => ({
  storeManager: {
    getState: (): { globals: { variables: Record<string, string> } } => ({
      globals: { variables: {} },
    }),
    setState: vi.fn(),
    flush: vi.fn(),
  },
}));
const input: VaultImport = {
  provider: '1password',
  key: 'token',
  reference: 'op://Example/API/token',
};
beforeEach(() => {
  vi.clearAllMocks();
});
it('rejects malformed CLI arguments and limits Bitwarden to a password by ID', () => {
  for (const reference of [
    '--help',
    'op://x/\na/b',
    'op://a/b/c?x',
    'op://a/b',
  ])
    expect(vaultCommand({ ...input, reference })).toBeUndefined();
  const id = 'eb7b0790-8a0a-4788-bc70-fad88f32665a';
  expect(
    vaultCommand({
      ...input,
      provider: 'bitwarden',
      reference: id,
    })?.args.slice(0, 3)
  ).toEqual(['get', 'password', id]);
});
it('waits for consent before accessing a CLI', async () => {
  vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({
    response: 0,
    checkboxChecked: false,
  });
  expect((await importVault(input)).ok).toBe(false);
  expect(exec).not.toHaveBeenCalled();
});
it('stores only as a flagged secret, with no CLI value returned over IPC', async () => {
  vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({
    response: 1,
    checkboxChecked: false,
  });
  exec.mockImplementationOnce((_file, _args, _opts, cb) =>
    cb(null, { stdout: 'dummy' })
  );
  expect(await importVault(input)).toEqual({ ok: true });
  expect(exec).toHaveBeenCalledWith(
    expect.any(String),
    ['read', '--no-newline', input.reference],
    expect.objectContaining({ shell: false }),
    expect.any(Function)
  );
  expect(storeManager.setState).toHaveBeenCalledWith({
    globals: expect.objectContaining({
      variableSecrets: { token: true },
      variables: { token: 'dummy' },
    }),
  });
});
it('keeps CLI diagnostic details private', async () => {
  vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({
    response: 1,
    checkboxChecked: false,
  });
  exec.mockImplementationOnce((_file, _args, _opts, cb) =>
    cb(Error('dummy-private'))
  );
  const result = await importVault(input);
  expect(JSON.stringify(result)).not.toContain('dummy-private');
  expect(result.ok).toBe(false);
  expect(storeManager.setState).not.toHaveBeenCalled();
});
