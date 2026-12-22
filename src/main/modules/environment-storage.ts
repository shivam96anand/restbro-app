import { randomUUID } from 'crypto';
import { safeStorage } from 'electron';
import { readFile, writeFile, rename } from 'fs/promises';
import type { Globals, AppState, Environment } from '../../shared/types';
import { publicValues } from '../../shared/environment-values';

type StoredScope = Globals & { sealedVariables?: string };
const cache = new WeakMap<Globals, { plain: string; sealed: string }>();

export class LockedVariables extends Error {
  constructor() {
    super(
      'Restbro cannot access the system keychain. Unlock it and retry. Secret values cannot be saved as plain text.'
    );
  }
}

function checkStorage(): void {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === 'linux' &&
      safeStorage.getSelectedStorageBackend() === 'basic_text')
  )
    throw new LockedVariables();
}

// The same serializer serves synchronous Time Machine snapshots and queued writes.
function seal<T extends StoredScope>(scope: T): T {
  if (!scope?.variableSecrets) return scope;
  const entries = Object.entries(scope.variables ?? {}).filter(
    ([key, value]) => scope.variableSecrets?.[key] === true && value !== ''
  );
  if (!entries.length) return scope;
  const plain = JSON.stringify(entries);
  let saved = cache.get(scope);
  if (saved?.plain !== plain) {
    try {
      checkStorage();
      saved = {
        plain,
        sealed: safeStorage.encryptString(plain).toString('base64'),
      };
      cache.set(scope, saved);
    } catch {
      throw new LockedVariables();
    }
  }
  return {
    ...scope,
    variables: publicValues(scope, ''),
    sealedVariables: saved.sealed,
  };
}

function open<T extends StoredScope>(scope: T): T {
  if (!scope || !Object.prototype.hasOwnProperty.call(scope, 'sealedVariables'))
    return scope;
  try {
    checkStorage();
    const entries: [string, string][] = JSON.parse(
      safeStorage.decryptString(Buffer.from(scope.sealedVariables!, 'base64'))
    );
    if (
      !Array.isArray(entries) ||
      entries.some(
        ([k, v]) => scope.variableSecrets?.[k] !== true || typeof v !== 'string'
      )
    )
      throw new LockedVariables();
    const result = {
      ...scope,
      variables: { ...scope.variables, ...Object.fromEntries(entries) },
    };
    delete result.sealedVariables;
    return result;
  } catch {
    throw new LockedVariables();
  }
}

export function protectScopes<T extends Partial<AppState>>(state: T): T {
  return {
    ...state,
    ...(state.environments && {
      environments: state.environments.map(seal<Environment>),
    }),
    ...(state.globals && { globals: seal(state.globals) }),
  };
}

export function unlockScopes<T extends Partial<AppState>>(state: T): T {
  return {
    ...state,
    ...(state.environments && {
      environments: state.environments.map(open<Environment>),
    }),
    ...(state.globals && { globals: open(state.globals) }),
  };
}

// Do not rewrite snapshots that are already protected. Install the new copy
// atomically so a failed upgrade leaves the original recoverable.
export async function upgradeBackup(path: string): Promise<void> {
  const data = JSON.parse(await readFile(path, 'utf8'));
  const scopes: StoredScope[] = [
    ...(data.environments ?? []),
    data.globals,
  ].filter(Boolean);
  if (
    !scopes.some(
      (scope) =>
        !scope.sealedVariables &&
        Object.keys(scope.variableSecrets ?? {}).some(
          (key) => scope.variableSecrets?.[key] && scope.variables?.[key]
        )
    )
  )
    return;
  const temp = path + '.' + randomUUID() + '.sealing';
  await writeFile(temp, JSON.stringify(protectScopes(data), null, 2), {
    mode: 0o600,
    flag: 'wx',
  });
  await rename(temp, path);
}
