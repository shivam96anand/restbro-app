/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CertificateSettings } from '../../../../shared/types';
import { SettingsModal } from '../settings-modal';

const state: CertificateSettings = {
  useSystemRoots: true,
  systemRootCount: 24,
  publicRootCount: 153,
  authorities: [],
  clients: [],
};
const authority = {
  id: 'ca-id',
  name: '<img src=x> Test CA',
  fingerprint: '01:02',
};
const success = { ok: true, state };
const api = {
  get: vi.fn(),
  pickFile: vi.fn(),
  setSystemTrust: vi.fn(),
  importCA: vi.fn(),
  addClient: vi.fn(),
  remove: vi.fn(),
};
let settings: SettingsModal;
const button = (label: string): HTMLButtonElement =>
  Array.from(document.querySelectorAll('button')).find(
    (element) => element.textContent?.trim() === label
  )!;
const input = (selector: string): HTMLInputElement =>
  document.querySelector<HTMLInputElement>(`input${selector}`)!;

async function openSecurity(): Promise<void> {
  settings.open('security');
  await vi.waitFor(() => expect(button('Add client')).toBeDefined());
}

async function pick(path: string | null, index = 0): Promise<void> {
  api.pickFile.mockResolvedValueOnce(
    path ? { id: 'id:' + index, name: path.split(/[\\/]/).pop() } : null
  );
  const file = document.querySelectorAll<HTMLButtonElement>(
    '.certificate-files button'
  )[index];
  file.click();
  await vi.waitFor(() => expect(file.disabled).toBe(false));
}

beforeEach(() => {
  vi.resetAllMocks();
  api.get.mockResolvedValue(success);
  Object.assign(window, { restbro: { certificates: api } });
  settings = new SettingsModal({
    onTimeoutChange: vi.fn(),
    onLayoutChange: vi.fn(),
  });
});

afterEach(() => {
  settings.close();
  document.body.replaceChildren();
});

describe('Security & Certificates', () => {
  it('loads only on demand and restores the actual trust value on failure', async () => {
    settings.open();
    expect(api.get).not.toHaveBeenCalled();
    button('Security & Certificates').click();
    await vi.waitFor(() => expect(button('Import CA')).toBeDefined());
    expect(document.body.textContent).toContain('153 bundled public roots');
    expect(document.body.textContent).toContain('24 roots');
    const system = input('[name="system-roots"]');
    expect(system.checked).toBe(true);
    api.setSystemTrust.mockResolvedValue({
      ok: false,
      error: 'Could not save.',
    });
    system.click();
    expect(api.setSystemTrust).toHaveBeenCalledWith(false);
    await vi.waitFor(() => expect(system.checked).toBe(true));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'Could not save.'
    );
    button('General').click();
    await openSecurity();
    expect(api.get).toHaveBeenCalledOnce();
  });

  it('allows retry after an IPC failure without exposing raw error text', async () => {
    api.get.mockRejectedValueOnce(new Error('internal secret'));
    settings.open('security');
    await vi.waitFor(() => expect(button('Try again')).toBeDefined());
    expect(document.body.textContent).not.toContain('internal secret');
    button('Try again').click();
    await vi.waitFor(() => expect(button('Import CA')).toBeDefined());
  });

  it('imports a CA through a dedicated picker and requires confirmation to remove it', async () => {
    const path = '/private/path/example.crt';
    api.importCA.mockResolvedValue({
      ok: true,
      state: { ...state, authorities: [authority] },
    });
    api.remove.mockResolvedValue(success);
    await openSecurity();
    button('Import CA').click();
    await pick(path);
    expect(api.pickFile).toHaveBeenCalledWith('ca');
    expect(document.body.innerHTML).not.toContain('/private/path');
    button('Import CA').click();
    expect(api.importCA).toHaveBeenCalledWith({
      fileId: 'id:0',
      passphrase: undefined,
    });
    await vi.waitFor(() =>
      expect(document.querySelector('summary')?.textContent).toBe(
        authority.name
      )
    );
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.textContent).toContain('SHA-256 01:02');
    const remove =
      document.querySelector<HTMLButtonElement>('.security-remove')!;
    remove.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await vi.waitFor(() =>
      expect(document.querySelector('.confirm-dialog-overlay')).toBeNull()
    );
    expect(settings.isOpen()).toBe(true);
    expect(api.remove).not.toHaveBeenCalled();
    remove.click();
    button('Remove').click();
    await vi.waitFor(() => expect(api.remove).toHaveBeenCalledWith('ca-id'));
    expect(document.querySelector('.security-entry')).toBeNull();
  });

  it('clears a JKS password if the file is replaced or the import fails', async () => {
    api.importCA.mockResolvedValue({
      ok: false,
      error: 'Check your password.',
    });
    await openSecurity();
    button('Import CA').click();
    await pick('/certs/old.JKS');
    const password = input('[type="password"]');
    expect(password.required).toBe(true);
    password.value = 'stale';
    await pick('/certs/new.jks');
    expect(password.value).toBe('');
    password.value = 'test';
    button('Import CA').click();
    expect(api.importCA).toHaveBeenCalledWith({
      fileId: 'id:0',
      passphrase: 'test',
    });
    expect(password.value).toBe('');
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('Check your password.')
    );
    expect(document.body.innerHTML).not.toContain('/certs/');
  });

  it('requires a separate key for PEM clients and displays only summary data', async () => {
    api.addClient.mockResolvedValue({
      ok: true,
      state: {
        ...state,
        clients: [
          {
            ...authority,
            host: 'api.example.com',
            port: 443,
            format: 'pem',
            expiresAt: '2000-01-01T00:00:00Z',
          },
        ],
      },
    });
    await openSecurity();
    button('Add client').click();
    input('[name="host"]').value = ' api.example.com ';
    await pick('/certs/client.pem');
    await pick(null);
    button('Add certificate').click();
    expect(api.addClient).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Choose the private key');
    await pick('/certs/client.key', 1);
    expect(api.pickFile.mock.calls.map(([kind]) => kind)).toEqual([
      'pem',
      'pem',
      'key',
    ]);
    button('Add certificate').click();
    expect(api.addClient).toHaveBeenCalledWith({
      host: 'api.example.com',
      port: 443,
      format: 'pem',
      fileId: 'id:0',
      keyId: 'id:1',
      passphrase: undefined,
    });
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain('api.example.com:443')
    );
    expect(document.body.textContent).toContain('Expired');
    expect(document.body.textContent).not.toContain('client.key');
  });

  it.each(['jks', 'pfx'])(
    'resets PEM files when changing to %s and clears the password on submit',
    async (format) => {
      api.addClient.mockResolvedValue(success);
      await openSecurity();
      button('Add client').click();
      input('[name="host"]').value = 'api.example.com';
      input('[name="port"]').value = '8443';
      await pick('/old.key', 1);
      const password = input('[type="password"]');
      password.value = 'stale';
      input(`[value="${format}"]`).click();
      expect(password.value).toBe('');
      expect(password.required).toBe(format === 'jks');
      const path = `C:\\certs\\new.${format}`;
      await pick(path);
      expect(api.pickFile).toHaveBeenLastCalledWith(format);
      expect(document.body.textContent).not.toContain('certs');
      password.value = 'test';
      button('Add certificate').click();
      expect(api.addClient).toHaveBeenCalledWith({
        host: 'api.example.com',
        port: 8443,
        format,
        fileId: 'id:0',
        keyId: undefined,
        passphrase: 'test',
      });
      expect(password.value).toBe('');
    }
  );

  it('clears unsaved secrets on tab change, cancel, and close', async () => {
    await openSecurity();
    button('Add client').click();
    let password = input('[type="password"]');
    password.value = 'test';
    button('General').click();
    expect(password.value).toBe('');
    button('Security & Certificates').click();
    password.value = 'test';
    button('Cancel').click();
    expect(password.value).toBe('');
    button('Add client').click();
    password = input('[type="password"]');
    password.value = 'test';
    password.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    expect(settings.isOpen()).toBe(false);
    expect(password.value).toBe('');
    expect(api.addClient).not.toHaveBeenCalled();
  });

  it('keeps keyboard navigation and request shortcuts inside Settings', async () => {
    await openSecurity();
    button('Add client').click();
    const onSend = vi.fn();
    document.addEventListener('keydown', onSend);
    const shortcut = new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    input('[name="host"]').dispatchEvent(shortcut);
    document.removeEventListener('keydown', onSend);
    expect(onSend).not.toHaveBeenCalled();
    expect(shortcut.defaultPrevented).toBe(true);
    const save = button('Add certificate');
    save.focus();
    save.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })
    );
    expect(document.activeElement).toBe(
      document.querySelector('.settings-modal-close')
    );
  });

  it('ignores a late file selection after cancelling the form', async () => {
    await openSecurity();
    button('Import CA').click();
    let choose!: (path: string) => void;
    const selection = new Promise<string>((resolve) => {
      choose = resolve;
    });
    api.pickFile.mockReturnValueOnce(selection);
    button('Choose file…').click();
    button('Cancel').click();
    button('Import CA').click();
    choose('/certs/stale.pem');
    await selection;
    expect(document.body.textContent).not.toContain('stale.pem');
    button('Import CA').click();
    expect(api.importCA).not.toHaveBeenCalled();
  });
});
