import type {
  CertificateFileKind,
  CertificateSelection,
  CertificateResult,
  ClientFormat,
} from '../../../shared/types';
import { iconHtml } from '../../utils/icons';

interface FormActions {
  cancel: () => void;
  save: (operation: () => Promise<CertificateResult>) => void;
  showError: (message: string) => void;
}

export function buildCertificateForm(
  kind: 'authority' | 'client',
  actions: FormActions
): HTMLFormElement {
  const isCA = kind === 'authority';
  const form = document.createElement('form');
  form.className = 'certificate-form';
  form.autocomplete = 'off';
  form.innerHTML = `
    <div class="settings-section">
      <h3 class="settings-label">${isCA ? 'Import a certificate authority' : 'Add a client certificate'}</h3>
      <p class="settings-description">${
        isCA
          ? 'This CA can verify servers across Restbro. Only import a certificate from a trusted source.'
          : 'The certificate will be used only for the exact host and port below.'
      }</p>
    </div>
    ${
      isCA
        ? ''
        : `
      <div class="certificate-target">
        <label>Host
          <input type="text" name="host" placeholder="api.example.com" required spellcheck="false">
        </label>
        <label>Port
          <input type="number" name="port" min="1" max="65535" value="443" required>
        </label>
      </div>
      <fieldset class="certificate-format">
        <legend>Format</legend>
        <label><input type="radio" name="format" value="pem" checked>PEM</label>
        <label><input type="radio" name="format" value="pfx">PFX / P12</label>
        <label><input type="radio" name="format" value="jks">JKS</label>
      </fieldset>
    `
    }
    <div class="certificate-files"></div>
    <label class="certificate-password">
      <span></span>
      <input type="password" autocomplete="off" spellcheck="false">
    </label>
    <div class="certificate-actions">
      <button type="button">Cancel</button>
      <button type="submit" class="security-save">${isCA ? 'Import CA' : 'Add certificate'}</button>
    </div>
  `;
  const files = form.querySelector<HTMLElement>('.certificate-files')!;
  const passwordLabel = form.querySelector<HTMLElement>(
    '.certificate-password'
  )!;
  const password = passwordLabel.querySelector('input')!;
  let file: CertificateSelection | undefined;
  let keyId = '';
  let format: ClientFormat = 'pem';

  function updatePassword(): void {
    const jks = isCA ? /\.jks$/i.test(file?.name || '') : format === 'jks';
    password.value = '';
    password.required = jks;
    passwordLabel.hidden = isCA && !jks;
    passwordLabel.querySelector('span')!.textContent = jks
      ? 'JKS password'
      : format === 'pem'
        ? 'Key passphrase (optional)'
        : 'Password (optional)';
  }

  function addFileButton(label: string, fileKind: CertificateFileKind): void {
    const row = document.createElement('div');
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = `${iconHtml('folder')} Choose file…`;
    button.setAttribute('aria-label', `Choose ${label}`);
    const name = document.createElement('span');
    name.textContent = 'No file selected';
    name.setAttribute('aria-live', 'polite');
    row.append(button, name);
    files.append(label, row);
    button.addEventListener('click', async () => {
      button.disabled = true;
      actions.showError('');
      try {
        const selected = await window.restbro.certificates.pickFile(fileKind);
        if (!selected || !button.isConnected || form.closest('[hidden]'))
          return;
        if (fileKind === 'key') keyId = selected.id;
        else file = selected;
        name.textContent = selected.name;
        updatePassword();
      } catch {
        if (button.isConnected)
          actions.showError(
            'Could not open the file picker. Please try again.'
          );
      } finally {
        button.disabled = false;
      }
    });
  }

  function updateFiles(): void {
    file = undefined;
    keyId = '';
    actions.showError('');
    files.replaceChildren();
    if (isCA) addFileButton('CA certificate (PEM, CRT, CER or JKS)', 'ca');
    else if (format === 'pem') {
      addFileButton('Client certificate (PEM)', 'pem');
      addFileButton('Private key', 'key');
    } else {
      addFileButton(
        format === 'jks' ? 'JKS keystore' : 'PFX or P12 file',
        format
      );
    }
    updatePassword();
  }

  form
    .querySelectorAll<HTMLInputElement>('input[name="format"]')
    .forEach((radio) => {
      radio.addEventListener('change', () => {
        format = radio.value as ClientFormat;
        updateFiles();
      });
    });
  updateFiles();
  form
    .querySelector('.certificate-actions button')!
    .addEventListener('click', () => {
      password.value = '';
      actions.cancel();
    });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!form.isConnected || form.closest('[hidden]')) return;
    if (!file || (!isCA && format === 'pem' && !keyId)) {
      actions.showError(
        !file
          ? 'Choose a certificate file.'
          : 'Choose the private key for this certificate.'
      );
      return;
    }
    const fileId = file.id;
    const passphrase = password.value || undefined;
    password.value = '';
    if (isCA) {
      actions.save(() =>
        window.restbro.certificates.importCA({ fileId, passphrase })
      );
    } else {
      const host = form
        .querySelector<HTMLInputElement>('[name="host"]')!
        .value.trim();
      const port =
        form.querySelector<HTMLInputElement>('[name="port"]')!.valueAsNumber;
      actions.save(() =>
        window.restbro.certificates.addClient({
          host,
          port,
          format,
          fileId,
          keyId: keyId || undefined,
          passphrase,
        })
      );
    }
  });
  return form;
}
