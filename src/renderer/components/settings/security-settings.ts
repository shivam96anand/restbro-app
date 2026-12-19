import type {
  CertificateResult,
  CertificateSettings,
  CertificateSummary,
  ClientCertificateSummary,
} from '../../../shared/types';
import { showConfirmDialog } from '../../utils/confirm-dialog';
import { iconHtml } from '../../utils/icons';
import { buildCertificateForm } from './certificate-form';

type Operation = () => Promise<CertificateResult>;
type Entry = CertificateSummary | ClientCertificateSummary;

export class SecuritySettings {
  private readonly controls = document.createElement('fieldset');
  private readonly error = document.createElement('p');

  constructor(private readonly panel: HTMLElement) {
    this.controls.className = 'security-settings';
    this.error.className = 'security-error';
    this.error.setAttribute('role', 'alert');
    this.error.hidden = true;
    panel.append(this.controls, this.error);
    this.load();
  }

  clearPassphrase(): void {
    const input = this.controls.querySelector<HTMLInputElement>(
      'input[type="password"]'
    );
    if (input) input.value = '';
  }

  private load(): void {
    this.controls.textContent = 'Loading certificate settings…';
    void this.run(
      () => window.restbro.certificates.get(),
      () => {
        const retry = document.createElement('button');
        retry.textContent = 'Try again';
        retry.addEventListener('click', () => this.load());
        this.controls.replaceChildren(retry);
      }
    );
  }

  private showError = (message: string): void => {
    this.error.textContent = message;
    this.error.hidden = !message;
    if (message) this.panel.scrollTop = this.panel.scrollHeight;
  };

  private async run(operation: Operation, onError?: () => void): Promise<void> {
    if (!this.panel.isConnected || this.controls.disabled) return;
    this.showError('');
    this.controls.disabled = true;
    this.controls.setAttribute('aria-busy', 'true');
    try {
      const result = await operation();
      if (!this.panel.isConnected) return;
      if (result.ok) {
        this.render(result.state);
        return;
      }
      onError?.();
      this.showError(result.error);
    } catch {
      if (!this.panel.isConnected) return;
      onError?.();
      this.showError(
        'Could not update certificate settings. Please try again.'
      );
    } finally {
      this.controls.disabled = false;
      this.controls.removeAttribute('aria-busy');
    }
  }

  private render(state: CertificateSettings): void {
    this.showError('');
    this.controls.innerHTML = `
      <section class="settings-section">
        <h3 class="settings-label">Server trust</h3>
        <p class="settings-description security-public">${iconHtml('check')} ${state.publicRootCount} bundled public roots · Always on</p>
        <label class="security-system">
          <input type="checkbox" name="system-roots">
          Trust system certificates
        </label>
        <p class="settings-description">${
          state.systemRootCount
            ? `${state.systemRootCount} roots from your operating system, including any added by your organization.`
            : 'No system roots detected. You can import a trusted certificate authority below.'
        }</p>
      </section>
    `;
    const system = this.controls.querySelector('input')!;
    system.checked = state.useSystemRoots;
    system.addEventListener('change', () => {
      void this.run(
        () => window.restbro.certificates.setSystemTrust(system.checked),
        () => {
          system.checked = state.useSystemRoots;
        }
      );
    });
    this.controls.append(
      this.section('authority', state),
      this.section('client', state)
    );
    this.panel.scrollTop = 0;
  }

  private section(
    kind: 'authority' | 'client',
    state: CertificateSettings
  ): HTMLElement {
    const isCA = kind === 'authority';
    const section = document.createElement('section');
    const entries = isCA ? state.authorities : state.clients;
    section.className = 'settings-section';
    section.innerHTML = `
      <div class="security-heading">
        <h3 class="settings-label">${isCA ? 'Certificate authorities' : 'Client certificates'}</h3>
        <button type="button">${iconHtml(isCA ? 'import' : 'plus')} ${isCA ? 'Import CA' : 'Add client'}</button>
      </div>
      <p class="settings-description">${
        isCA
          ? 'Trust a private or corporate CA for server verification.'
          : 'Use a certificate for mutual TLS on a specific host and port.'
      }</p>
    `;
    section.querySelector('button')!.addEventListener('click', () => {
      this.showError('');
      const form = buildCertificateForm(kind, {
        cancel: () => this.render(state),
        save: (operation) => void this.run(operation),
        showError: this.showError,
      });
      this.controls.replaceChildren(form);
      this.panel.scrollTop = 0;
      form.querySelector<HTMLElement>('input, button')?.focus();
    });
    for (const entry of entries) section.appendChild(this.entry(entry));
    return section;
  }

  private entry(entry: Entry): HTMLElement {
    const row = document.createElement('div');
    row.className = 'security-entry';
    const client = 'host' in entry;
    const title = client
      ? `${entry.host.includes(':') ? `[${entry.host}]` : entry.host}:${entry.port}`
      : entry.name;
    const summary = document.createElement('summary');
    summary.textContent = title;
    const details = document.createElement('details');
    const fingerprint = document.createElement('code');
    fingerprint.textContent = `SHA-256 ${entry.fingerprint}`;
    details.append(summary, fingerprint);
    const caption = document.createElement('p');
    caption.className = 'settings-description';
    if (client)
      caption.textContent = `${entry.name} · ${entry.format.toUpperCase()}`;
    if (entry.expiresAt) {
      const date = new Date(entry.expiresAt);
      const expired = date.getTime() < Date.now();
      const expiry = document.createElement('span');
      expiry.textContent = `${expired ? 'Expired' : 'Expires'} ${date.toLocaleDateString()}`;
      if (expired) expiry.className = 'security-expired';
      if (client) caption.append(' · ');
      caption.appendChild(expiry);
    }
    const info = document.createElement('div');
    info.append(details, caption);
    const remove = document.createElement('button');
    remove.className = 'security-remove';
    remove.title = `Remove ${title}`;
    remove.setAttribute('aria-label', remove.title);
    remove.innerHTML = iconHtml('trash');
    remove.addEventListener('click', async () => {
      const confirmed = await showConfirmDialog({
        title: client
          ? 'Remove client certificate?'
          : 'Remove certificate authority?',
        message: client
          ? `Restbro will stop sending this certificate to ${title}.`
          : `Remove ${title} from the list of trusted authorities in Restbro?`,
        confirmLabel: 'Remove',
        destructive: true,
      });
      if (confirmed && row.isConnected) {
        void this.run(() => window.restbro.certificates.remove(entry.id));
      } else {
        remove.focus();
      }
    });
    row.append(info, remove);
    return row;
  }
}
