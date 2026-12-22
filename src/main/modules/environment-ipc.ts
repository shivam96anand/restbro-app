import { ipcMain, dialog } from 'electron';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { existsSync } from 'fs';
import { readFile, stat, writeFile } from 'fs/promises';
import { join } from 'path';
import { IPC_CHANNELS } from '../../shared/ipc';
import type {
  EnvironmentResult,
  DotenvImport,
  Globals,
  VaultImport,
} from '../../shared/types';
import {
  validVariableKey,
  parseVariables,
  formatVariables,
} from '../../shared/environment-bulk';
import { enabled } from '../../shared/environment-values';
import { storeManager } from './store-manager';

const execute = promisify(execFile);
const limit = 2 * 1024 * 1024;
const cancelled = { ok: false as const };

async function readDotenv(): Promise<DotenvImport> {
  try {
    const file = await dialog.showOpenDialog({
      title: 'Import .env variables',
      properties: ['openFile', 'showHiddenFiles'],
    });
    if (file.canceled || !file.filePaths[0]) return cancelled;
    const path = file.filePaths[0];
    const info = await stat(path);
    if (!info.isFile() || info.size > limit)
      return { ok: false, error: 'Choose a .env file up to 2 MB.' };
    const text = await readFile(path, 'utf8');
    return { ok: true, values: parseVariables(text, '.env') };
  } catch {
    return {
      ok: false,
      error: 'Could not read the file. Check .env syntax and duplicate keys.',
    };
  }
}

async function exportDotenv(scope: Globals): Promise<EnvironmentResult> {
  try {
    const text = formatVariables(enabled(scope), '.env');
    if (!text || Buffer.byteLength(text) > limit)
      return {
        ok: false,
        error: 'Export requires enabled, non-secret values up to 2 MB.',
      };
    const file = await dialog.showSaveDialog({
      title: 'Export public values only',
      defaultPath: 'restbro.env',
    });
    if (file.canceled || !file.filePath) return cancelled;
    await writeFile(file.filePath, text + '\n', { mode: 0o600 });
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not write the .env file.' };
  }
}

// A vault read is always interactive. Imported workspaces cannot trigger it.
export function vaultCommand(
  input: VaultImport
): { name: string; args: string[] } | undefined {
  if (
    !input ||
    typeof input.key !== 'string' ||
    !validVariableKey(input.key) ||
    typeof input.reference !== 'string' ||
    input.reference.length > 512
  )
    return;
  const ref = input.reference;
  if (
    input.provider === '1password' &&
    /^op:\/\/[a-z0-9_ .-]+\/[a-z0-9_ .-]+\/(?:[a-z0-9_ .-]+\/)?[a-z0-9_ .-]+$/i.test(
      ref
    )
  ) {
    return { name: 'op', args: ['read', '--no-newline', ref] };
  }
  if (
    input.provider === 'bitwarden' &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(ref)
  ) {
    return {
      name: 'bw',
      args: ['get', 'password', ref, '--raw', '--nointeraction'],
    };
  }
}
function executable(name: string): string | undefined {
  const dirs =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\1Password CLI',
          'C:\\Program Files\\Bitwarden CLI',
          ...(process.env.PATH ?? '')
            .split(';')
            .filter((s) => /^[a-z]:\\/i.test(s)),
        ]
      : [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          '/usr/bin',
          ...(process.env.PATH ?? '')
            .split(':')
            .filter((s) => s.startsWith('/')),
        ];
  return dirs
    .map((dir) =>
      join(dir, process.platform === 'win32' ? name + '.exe' : name)
    )
    .find((file) => existsSync(file));
}

export async function importVault(
  input: VaultImport
): Promise<EnvironmentResult> {
  const command = vaultCommand(input);
  if (!command)
    return { ok: false, error: 'Check the key and vault reference.' };
  const binary = executable(command.name);
  if (!binary)
    return {
      ok: false,
      error:
        'Install the ' +
        command.name +
        ' CLI and make it available to Restbro.',
    };
  if (command.name === 'bw' && !process.env.BW_SESSION)
    return {
      ok: false,
      error:
        'Start Restbro from a terminal with an unlocked Bitwarden CLI session.',
    };
  const { key, environmentId: id } = input;
  const state = storeManager.getState();
  const target = id
    ? state.environments.find((e) => e.id === id)
    : state.globals;
  if (!target)
    return { ok: false, error: 'Save this environment before importing.' };
  try {
    const answer = await dialog.showMessageBox({
      type: 'question',
      message:
        'Import a secret from ' +
        (command.name === 'op' ? '1Password' : 'Bitwarden') +
        '?',
      detail:
        input.reference +
        '\nSave as ' +
        key +
        ' in ' +
        (id && 'name' in target ? target.name : 'Globals') +
        '. This replaces any previous value.',
      buttons: ['Cancel', 'Import secret'],
      defaultId: 0,
      cancelId: 0,
    });
    if (answer.response !== 1) return cancelled;
    const result = await execute(binary, command.args, {
      encoding: 'utf8',
      timeout: 60000,
      maxBuffer: 65536,
      windowsHide: true,
      shell: false,
    });
    const value =
      command.name === 'bw'
        ? result.stdout.replace(/\r?\n$/, '')
        : result.stdout;
    if (!value) throw new Error();
    const latest = storeManager.getState();
    const current = id
      ? latest.environments.find((e) => e.id === id)
      : latest.globals;
    if (!current || current.variables[key] !== target.variables[key])
      return { ok: false, error: 'The destination changed. Try again.' };
    const updated = {
      ...current,
      variables: { ...current.variables, [key]: value },
      variableSecrets: { ...current.variableSecrets, [key]: true },
      variableDisabled: { ...current.variableDisabled, [key]: false },
    };
    storeManager.setState(
      id
        ? {
            environments: latest.environments.map((e) =>
              e.id === id ? { ...e, ...updated } : e
            ),
          }
        : { globals: updated }
    );
    await storeManager.flush(true);
    return { ok: true };
  } catch {
    return {
      ok: false,
      error:
        'Import failed. Check CLI access, the reference and your system keychain.',
    };
  }
}

export function registerEnvironmentHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.STORE_IMPORT_DOTENV, readDotenv);
  ipcMain.handle(IPC_CHANNELS.STORE_EXPORT_DOTENV, (_, scope: Globals) =>
    exportDotenv(scope)
  );
  ipcMain.handle(IPC_CHANNELS.STORE_IMPORT_VAULT, (_, input: VaultImport) =>
    importVault(input)
  );
}
