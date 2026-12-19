import { iconHtml } from '../../utils/icons';
import { SecuritySettings } from './security-settings';
import {
  clampBodyFontSize,
  getBodyFontSize,
  setBodyFontSize,
} from '../../utils/body-font-size';
import {
  MAX_BODY_FONT_SIZE,
  MIN_BODY_FONT_SIZE,
} from '../../../shared/constants';

type LayoutMode = 'horizontal' | 'vertical';
type SettingsTab = 'general' | 'security';

interface SettingsModalCallbacks {
  onTimeoutChange: (ms: number) => void;
  onLayoutChange: (mode: LayoutMode) => void;
}

export class SettingsModal {
  private overlay: HTMLElement | null = null;
  private previousFocus: HTMLElement | null = null;
  private security: SecuritySettings | null = null;
  private currentTimeoutMs = 60000;
  private currentLayout: LayoutMode = 'horizontal';

  constructor(private readonly callbacks: SettingsModalCallbacks) {}

  setValues(timeoutMs: number, layout: LayoutMode): void {
    this.currentTimeoutMs = timeoutMs;
    this.currentLayout = layout;
  }

  open(section: SettingsTab = 'general'): void {
    if (!this.overlay) {
      this.previousFocus = document.activeElement as HTMLElement | null;
      this.overlay = this.buildOverlay();
      document.body.appendChild(this.overlay);
      document.addEventListener('keydown', this.onKeyDown, true);
    }
    this.selectTab(section);
    if (section === 'general') {
      this.overlay
        .querySelector<HTMLInputElement>('.settings-timeout-input')
        ?.focus();
    }
  }

  close(): void {
    if (!this.overlay) return;
    document.removeEventListener('keydown', this.onKeyDown, true);
    this.security?.clearPassphrase();
    this.security = null;
    this.overlay.remove();
    this.overlay = null;
    this.previousFocus?.focus();
    this.previousFocus = null;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.overlay || document.querySelector('.confirm-dialog-overlay'))
      return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    } else if (event.key === 'Tab') {
      const items = Array.from(
        this.overlay.querySelectorAll<HTMLElement>(
          ':is(button, input, summary):not(:disabled)'
        )
      ).filter((item) => item.tabIndex >= 0 && !item.closest('[hidden]'));
      const first = items[0];
      const last = items[items.length - 1];
      if (
        !this.overlay.contains(document.activeElement) ||
        document.activeElement === (event.shiftKey ? first : last)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
  };

  isOpen(): boolean {
    return this.overlay !== null;
  }

  private selectTab(section: SettingsTab): void {
    if (!this.overlay) return;
    const active = `settings-${section}`;
    this.overlay
      .querySelectorAll<HTMLButtonElement>('[role="tab"]')
      .forEach((button) => {
        const selected = button.getAttribute('aria-controls') === active;
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
        if (selected) button.focus();
      });
    this.overlay
      .querySelectorAll<HTMLElement>('[role="tabpanel"]')
      .forEach((panel) => {
        panel.hidden = panel.id !== active;
      });
    if (section === 'security') {
      this.security ??= new SecuritySettings(
        this.overlay.querySelector<HTMLElement>('#settings-security')!
      );
    } else {
      this.security?.clearPassphrase();
    }
  }

  private buildOverlay(): HTMLElement {
    const overlay = document.createElement('div');
    overlay.className = 'settings-modal-overlay';
    overlay.innerHTML = `
      <div class="settings-modal" role="dialog" aria-modal="true" aria-label="Settings">
        <div class="settings-modal-header">
          <h2 class="settings-modal-title">${iconHtml('settings')} Settings</h2>
          <button class="settings-modal-close" title="Close" aria-label="Close settings">${iconHtml('close')}</button>
        </div>
        <div class="settings-tabs" role="tablist" aria-label="Settings">
          <button id="settings-general-tab" role="tab" aria-controls="settings-general">General</button>
          <button id="settings-security-tab" role="tab" aria-controls="settings-security">Security &amp; Certificates</button>
        </div>
        <div class="settings-modal-body" role="tabpanel" id="settings-general" aria-labelledby="settings-general-tab"></div>
        <div class="settings-modal-body" role="tabpanel" id="settings-security" aria-labelledby="settings-security-tab"></div>
      </div>
    `;
    overlay
      .querySelector('#settings-general')!
      .append(
        this.buildTimeoutSection(),
        this.buildBodyFontSection(),
        this.buildLayoutSection()
      );
    overlay
      .querySelector('.settings-modal-close')!
      .addEventListener('click', () => this.close());
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) this.close();
    });
    // Keep app shortcuts such as Send scoped to the workspace behind Settings.
    overlay.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey) {
        event.stopPropagation();
        if (event.key === 'Enter') event.preventDefault();
      }
    });
    const tabs = overlay.querySelector<HTMLElement>('.settings-tabs')!;
    tabs
      .querySelector('#settings-general-tab')!
      .addEventListener('click', () => this.selectTab('general'));
    tabs
      .querySelector('#settings-security-tab')!
      .addEventListener('click', () => this.selectTab('security'));
    tabs.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        tabs
          .querySelector<HTMLButtonElement>('[aria-selected="false"]')
          ?.click();
      }
    });
    return overlay;
  }

  private buildTimeoutSection(): HTMLElement {
    const section = document.createElement('div');
    section.className = 'settings-section';

    const label = document.createElement('label');
    label.className = 'settings-label';
    label.textContent = 'Request Timeout';

    const description = document.createElement('p');
    description.className = 'settings-description';
    description.textContent =
      'Default timeout for API requests. Set to 0 for no timeout.';

    const row = document.createElement('div');
    row.className = 'settings-input-row';

    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'settings-timeout-input';
    input.min = '0';
    input.step = '1';
    input.value = String(Math.round(this.currentTimeoutMs / 1000));
    input.placeholder = '60';

    const unit = document.createElement('span');
    unit.className = 'settings-input-unit';
    unit.textContent = 'seconds';

    input.addEventListener('change', () => {
      const seconds = Math.max(0, parseInt(input.value, 10) || 0);
      input.value = String(seconds);
      this.currentTimeoutMs = seconds * 1000;
      this.callbacks.onTimeoutChange(this.currentTimeoutMs);
    });

    row.appendChild(input);
    row.appendChild(unit);

    section.appendChild(label);
    section.appendChild(description);
    section.appendChild(row);
    return section;
  }

  /**
   * Default font size for the request payload and response body editors.
   * Shares one value with the A- / A+ controls in both panes, so this input
   * mirrors whatever the user last landed on.
   */
  private buildBodyFontSection(): HTMLElement {
    const section = document.createElement('div');
    section.className = 'settings-section';

    const label = document.createElement('label');
    label.className = 'settings-label';
    label.textContent = 'Body Font Size';

    const description = document.createElement('p');
    description.className = 'settings-description';
    description.textContent =
      'Font size for the request payload and response body editors. Applied on every launch.';

    const row = document.createElement('div');
    row.className = 'settings-input-row';

    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'settings-font-size-input';
    input.min = String(MIN_BODY_FONT_SIZE);
    input.max = String(MAX_BODY_FONT_SIZE);
    input.step = '1';
    input.value = String(getBodyFontSize());

    const unit = document.createElement('span');
    unit.className = 'settings-input-unit';
    unit.textContent = 'px';

    input.addEventListener('change', () => {
      const px = clampBodyFontSize(parseInt(input.value, 10));
      input.value = String(px);
      setBodyFontSize(px);
    });

    row.appendChild(input);
    row.appendChild(unit);

    section.appendChild(label);
    section.appendChild(description);
    section.appendChild(row);
    return section;
  }

  private buildLayoutSection(): HTMLElement {
    const section = document.createElement('div');
    section.className = 'settings-section';

    const label = document.createElement('label');
    label.className = 'settings-label';
    label.textContent = 'Request / Response Layout';

    const description = document.createElement('p');
    description.className = 'settings-description';
    description.textContent =
      'Choose how the request and response panels are arranged.';

    const toggleRow = document.createElement('div');
    toggleRow.className = 'settings-layout-toggle';

    const btnH = document.createElement('button');
    btnH.className = `settings-layout-btn${this.currentLayout === 'horizontal' ? ' active' : ''}`;
    btnH.dataset.mode = 'horizontal';
    btnH.innerHTML = `
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
        <rect x="1" y="2" width="8" height="16" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/>
        <rect x="11" y="2" width="8" height="16" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/>
      </svg>
      <span>Side by Side</span>
    `;

    const btnV = document.createElement('button');
    btnV.className = `settings-layout-btn${this.currentLayout === 'vertical' ? ' active' : ''}`;
    btnV.dataset.mode = 'vertical';
    btnV.innerHTML = `
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
        <rect x="2" y="1" width="16" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/>
        <rect x="2" y="11" width="16" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/>
      </svg>
      <span>Stacked</span>
    `;

    const handleClick = (mode: LayoutMode): void => {
      this.currentLayout = mode;
      btnH.classList.toggle('active', mode === 'horizontal');
      btnV.classList.toggle('active', mode === 'vertical');
      this.callbacks.onLayoutChange(mode);
    };

    btnH.addEventListener('click', () => handleClick('horizontal'));
    btnV.addEventListener('click', () => handleClick('vertical'));

    toggleRow.appendChild(btnH);
    toggleRow.appendChild(btnV);

    section.appendChild(label);
    section.appendChild(description);
    section.appendChild(toggleRow);
    return section;
  }
}
