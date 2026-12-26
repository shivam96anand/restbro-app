import { iconHtml } from '../../utils/icons';
import { detectVariables } from './variable-detection';
import { readTemplateInput } from './variable-input-display';

const VARIABLE_CHANGE_EVENTS = [
  'environment-tokens-invalidated',
  'environment-changed',
  'globals-updated',
  'folder-variables-changed',
];

interface SecretElements {
  input: HTMLInputElement;
  button: HTMLButtonElement;
  preview: HTMLElement;
}

/**
 * Shows the OAuth client secret on an explicit click. Literal secrets are
 * unmasked in place. Resolved variables go to a separate read-only element,
 * because any value placed in the input would be saved with the request.
 */
export class OAuthSecretReveal {
  private version = 0;

  constructor(private resolve: (template: string) => Promise<string>) {
    VARIABLE_CHANGE_EVENTS.forEach((name) =>
      document.addEventListener(name, () => this.clearPreview())
    );
  }

  async toggle(): Promise<void> {
    const elements = this.getElements();
    if (!elements) return;
    const { input, preview } = elements;

    if (input.type === 'text' || !preview.hidden) {
      input.type = 'password';
      this.clearPreview();
      return;
    }

    const template = readTemplateInput(input);
    if (detectVariables(template).length === 0) {
      input.type = 'text';
      this.updateButton(elements);
      return;
    }

    const version = ++this.version;
    let text: string;
    let isMessage = false;
    try {
      text = await this.resolve(template);
      if (text === template || text === '') {
        text = text ? 'Variable is not defined' : 'Value is empty';
        isMessage = true;
      }
    } catch {
      text = 'Could not resolve the secret. Please try again.';
      isMessage = true;
    }
    if (version !== this.version) return;

    preview.textContent = text;
    preview.classList.toggle('is-message', isMessage);
    preview.hidden = false;
    this.updateButton(elements);
  }

  /** Removes a resolved secret from the page and drops any pending reveal. */
  clearPreview(): void {
    this.version++;
    const elements = this.getElements();
    if (!elements) return;
    elements.preview.textContent = '';
    elements.preview.hidden = true;
    this.updateButton(elements);
  }

  private updateButton({ input, button, preview }: SecretElements): void {
    const revealed = input.type === 'text' || !preview.hidden;
    button.innerHTML = iconHtml(revealed ? 'eye-off' : 'eye');
    button.title = revealed ? 'Hide secret' : 'Show secret';
  }

  private getElements(): SecretElements | null {
    const input = document.getElementById(
      'oauth-client-secret'
    ) as HTMLInputElement | null;
    const button = document.getElementById(
      'oauth-eye-button'
    ) as HTMLButtonElement | null;
    const preview = document.getElementById('oauth-secret-preview');
    return input && button && preview ? { input, button, preview } : null;
  }
}
