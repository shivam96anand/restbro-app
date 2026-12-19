import { dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { open } from 'fs/promises';
import { randomUUID } from 'crypto';
import { basename, extname } from 'path';
import { IPC_CHANNELS } from '../../shared/ipc';
import type {
  CertificateFileKind,
  CertificateImport,
  CertificateResult,
  CertificateSummary,
  ClientCertificateImport,
} from '../../shared/types';
import {
  CertificateError,
  importAuthorities,
  importIdentity,
  type CertificateStore,
} from './certificate-store';
import { clearHttpsAgentCache, trustCounts } from './https-agent-cache';
import { storeManager } from './store-manager';
import { windowManager } from './window-manager';

const extensions: Record<CertificateFileKind, string[]> = {
  ca: ['pem', 'crt', 'cer', 'jks'],
  pem: ['pem', 'crt', 'cer'],
  key: ['pem', 'key'],
  jks: ['jks'],
  pfx: ['pfx', 'p12'],
};

// A private key selected here must never become readable via files.readFile.
const selections = new Map<CertificateFileKind, { id: string; path: string }>();

function trustedWindow(event: IpcMainInvokeEvent) {
  const win = windowManager.getMainWindow();
  if (
    !win ||
    event.sender !== win.webContents ||
    event.senderFrame !== win.webContents.mainFrame
  )
    throw new CertificateError(
      'Open Security & Certificates in the main window.'
    );
  return win;
}

async function pickedFile(kind: CertificateFileKind, id?: string) {
  const selection = selections.get(kind);
  if (!selection || selection.id !== id)
    throw new CertificateError('Choose a certificate file first.');
  const file = await open(selection.path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.size > 4 * 1024 * 1024)
      throw new CertificateError('Choose a nonempty file up to 4 MB.');
    return {
      bytes: await file.readFile(),
      jks: extname(selection.path).toLowerCase() === '.jks',
    };
  } finally {
    await file.close();
  }
}

function summary({ id, name, fingerprint, expiresAt }: CertificateSummary) {
  return { id, name, fingerprint, expiresAt };
}

function settings(): CertificateResult {
  const { useSystemRoots, authorities, clients } =
    storeManager.getCertificateStore();
  return {
    ok: true,
    state: {
      useSystemRoots,
      ...trustCounts(),
      authorities: authorities.map(summary),
      clients: clients.map((c) => ({
        ...summary(c),
        host: c.host,
        port: c.port,
        format: c.format,
      })),
    },
  };
}

type Change<T> = (
  store: CertificateStore,
  input: T
) => CertificateStore | Promise<CertificateStore>;

function handle<T>(channel: string, change?: Change<T>) {
  ipcMain.handle(
    channel,
    async (event, input: T): Promise<CertificateResult> => {
      try {
        trustedWindow(event);
        if (!change) selections.clear();
        if (change) {
          const snapshot = storeManager.getCertificateStore();
          const updated = await change(snapshot, input);
          if (snapshot !== storeManager.getCertificateStore())
            throw new CertificateError(
              'Certificate settings changed. Reopen settings and try again.'
            );
          storeManager.setCertificateStore(updated);
          clearHttpsAgentCache();
          selections.clear();
        }
        return settings();
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof CertificateError
              ? error.message
              : 'Unable to access the certificate or system keychain. Check file access and try again.',
        };
      }
    }
  );
}

async function addAuthorities(
  store: CertificateStore,
  input: CertificateImport
) {
  const file = await pickedFile('ca', input.fileId);
  const imported = importAuthorities(file.bytes, file.jks, input.passphrase);
  const existing = new Set(store.authorities.map((c) => c.fingerprint));
  const authorities = [...store.authorities];
  for (const cert of imported) {
    if (!existing.has(cert.fingerprint)) authorities.push(cert);
    existing.add(cert.fingerprint);
  }
  if (authorities.length === store.authorities.length)
    throw new CertificateError('This CA is already trusted.');
  return { ...store, authorities };
}

async function addClient(
  store: CertificateStore,
  input: ClientCertificateImport
) {
  if (!['pem', 'pfx', 'jks'].includes(input.format))
    throw new CertificateError('Choose PEM, PFX or JKS.');
  const file = await pickedFile(input.format, input.fileId);
  const key =
    input.format === 'pem' ? await pickedFile('key', input.keyId) : undefined;
  const client = await importIdentity(input, file.bytes, key?.bytes);
  if (
    store.clients.some((c) => c.host === client.host && c.port === client.port)
  )
    throw new CertificateError(
      'Remove the existing client certificate for this host and port first.'
    );
  return { ...store, clients: [...store.clients, client] };
}

export function registerCertificateHandlers(): void {
  ipcMain.handle(
    IPC_CHANNELS.CERTIFICATES_PICK_FILE,
    async (event, kind: CertificateFileKind) => {
      const win = trustedWindow(event);
      if (!Object.prototype.hasOwnProperty.call(extensions, kind)) return null;
      const result = await dialog.showOpenDialog(win, {
        title: kind === 'key' ? 'Choose a private key' : 'Choose a certificate',
        properties: ['openFile'],
        filters: [
          {
            name: kind === 'key' ? 'Private key' : 'Certificates',
            extensions: extensions[kind],
          },
        ],
      });
      const path = result.filePaths[0];
      if (result.canceled || !path) return null;
      const id = randomUUID();
      selections.set(kind, { id, path });
      return { id, name: basename(path) };
    }
  );
  handle(IPC_CHANNELS.CERTIFICATES_GET);
  handle(IPC_CHANNELS.CERTIFICATES_SYSTEM_TRUST, (store, enabled: boolean) => {
    if (typeof enabled !== 'boolean')
      throw new CertificateError('Invalid system trust option.');
    return { ...store, useSystemRoots: enabled };
  });
  handle(IPC_CHANNELS.CERTIFICATES_IMPORT_CA, addAuthorities);
  handle(IPC_CHANNELS.CERTIFICATES_ADD_CLIENT, addClient);
  handle(IPC_CHANNELS.CERTIFICATES_REMOVE, (store, id: string) => ({
    ...store,
    authorities: store.authorities.filter((c) => c.id !== id),
    clients: store.clients.filter((c) => c.id !== id),
  }));
}
