import { it, expect, vi } from 'vitest';
import { safeStorage } from 'electron';
import { readFile, writeFile, rename } from 'fs/promises';
vi.mock('fs/promises', () => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  rename: vi.fn(),
}));
import {
  protectScopes,
  upgradeBackup,
  unlockScopes,
  LockedVariables,
} from '../environment-storage';
import { exportScope } from '../../../shared/environment-values';
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => true),
    getSelectedStorageBackend: (): string => 'gnome_libsecret',
    encryptString: (s: string): Buffer => Buffer.from(s),
    decryptString: (b: Buffer): string => b.toString(),
  },
}));
const env = {
  id: 'one',
  name: 'Dev',
  variables: { pin: 'dummy-private', host: 'api' },
  variableSecrets: { pin: true },
};
it('separates backups from shareable copies without changing live values', () => {
  const original = { environments: [env], globals: env };
  const stored = protectScopes(original);
  expect(JSON.stringify(stored)).not.toContain('dummy-private');
  expect(unlockScopes(JSON.parse(JSON.stringify(stored)))).toEqual(original);
  expect(exportScope(env).variables).toEqual({ pin: '', host: 'api' });
  expect(env.variables.pin).toBe('dummy-private');
});
it('fails closed if the keychain cannot open or save secrets', () => {
  const stored = protectScopes({ globals: env });
  vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValueOnce(false);
  expect(() => unlockScopes(stored)).toThrow(LockedVariables);
  vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValueOnce(false);
  expect(() => protectScopes({ globals: { ...env } })).toThrow(LockedVariables);
});

it('upgrades a legacy snapshot once, then leaves the encrypted file intact', async () => {
  const legacy = { environments: [env], globals: env, history: [] };
  vi.mocked(readFile).mockResolvedValueOnce(JSON.stringify(legacy));
  await upgradeBackup('backup.json');
  const [temp, text, options] = vi.mocked(writeFile).mock.calls[0];
  expect(temp).not.toEqual('backup.json');
  expect(options).toMatchObject({ mode: 0o600, flag: 'wx' });
  expect(text).not.toContain('dummy-private');
  expect(unlockScopes(JSON.parse(String(text)))).toEqual(legacy);
  expect(rename).toHaveBeenCalledWith(temp, 'backup.json');
  vi.mocked(readFile).mockResolvedValueOnce(String(text));
  await upgradeBackup('backup.json');
  expect(writeFile).toHaveBeenCalledTimes(1);
});
