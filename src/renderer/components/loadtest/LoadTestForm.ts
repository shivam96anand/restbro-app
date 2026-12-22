import {
  enabled,
  effectiveEnvironment,
  selectedEnvironment,
} from '../../../shared/environment-values';
import { TargetAdHocEditor } from './TargetAdHocEditor';
import {
  ApiRequest,
  Collection,
  Environment,
  LoadTestConfig,
  LoadTestTargetAdHoc,
} from '../../../shared/types';
import { buildFolderVars } from '../request/variable-detection';
import { iconHtml } from '../../utils/icons';

export class LoadTestForm {
  private container: HTMLElement | null = null;
  private targetEditor: TargetAdHocEditor;
  private collections: Collection[] = [];
  private environments: Environment[] = [];
  private globals: { variables: Record<string, string> } = { variables: {} };
  private suspended = false;
  private manuallySelected = false;
  private initialActive?: string;
  private selectedEnvironmentId: string | undefined;
  private expandedFolders = new Set<string>();
  private selectedRequestId: string | null = null;
  private selectedCollectionId: string | null = null;

  public onStart: ((config: LoadTestConfig) => void) | null = null;

  constructor() {
    this.targetEditor = new TargetAdHocEditor();
  }

  async loadCollections(): Promise<void> {
    try {
      const state = await window.restbro.loadtest.context();
      this.collections = state.collections || [];
      this.environments = state.environments || [];
      this.globals = state.globals || { variables: {} };
      // Default the load-test environment to whatever is active in the UI so
      // variables/OAuth resolve the same way a normal "Send" would, unless the
      // user already picked one (e.g. when restoring a previous run).
      if (this.selectedEnvironmentId === undefined) {
        this.initialActive = state.activeEnvironmentId;
        this.selectedEnvironmentId = state.activeEnvironmentId ?? '';
      }
      this.renderEnvironmentOptions();
      this.renderCollectionTree();
      this.updateEditorVariableContext();
    } catch (error) {
      console.error('Failed to load collections:', error);
    }
  }

  /**
   * Pushes the current variable-resolution context (selected environment,
   * globals, and the selected request's folder chain) into the ad-hoc editor so
   * {{variables}} are colored and their hover tooltips show the right values.
   */
  private updateEditorVariableContext(): void {
    if (!this.manuallySelected && !this.initialActive) {
      this.selectedEnvironmentId =
        selectedEnvironment(
          { environments: this.environments, collections: this.collections },
          this.selectedCollectionId ?? undefined
        )?.id ?? '';
      this.renderEnvironmentOptions();
    }
    const env = this.selectedEnvironmentId
      ? effectiveEnvironment(this.environments, this.selectedEnvironmentId)
      : undefined;
    const folderVars = buildFolderVars(
      this.selectedCollectionId || undefined,
      this.collections
    );
    if (!this.suspended)
      this.targetEditor.setVariableContext(
        enabled(env),
        enabled(this.globals),
        folderVars
      );
  }

  private renderEnvironmentOptions(): void {
    if (!this.container) return;

    const select = this.container.querySelector(
      '#loadtest-environment'
    ) as HTMLSelectElement | null;
    if (!select) return;

    select.innerHTML = '';

    const noneOption = document.createElement('option');
    noneOption.value = '';
    noneOption.textContent = 'No Environment';
    select.appendChild(noneOption);

    this.environments.forEach((env) => {
      const option = document.createElement('option');
      option.value = env.id;
      option.textContent = env.name;
      select.appendChild(option);
    });

    if (
      this.selectedEnvironmentId &&
      !this.environments.some((env) => env.id === this.selectedEnvironmentId)
    ) {
      select.add(
        new Option('Environment unavailable', this.selectedEnvironmentId)
      );
    }
    select.value = this.selectedEnvironmentId ?? '';
  }

  private renderCollectionTree(): void {
    if (!this.container) return;

    const tree = this.container.querySelector(
      '#collection-tree'
    ) as HTMLElement | null;
    if (!tree) return;

    const rootCollections = this.collections
      .filter((c) => !c.parentId)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    if (rootCollections.length === 0) {
      tree.innerHTML = `
        <div class="loadtest-collections-empty">
          No collections found. Create a folder or request to get started.
        </div>
      `;
      return;
    }

    tree.innerHTML = '';
    rootCollections.forEach((collection) => {
      const element = this.createCollectionElement(collection, 0);
      tree.appendChild(element);
    });
  }

  private createCollectionElement(
    collection: Collection,
    depth: number
  ): HTMLElement {
    const container = document.createElement('div');
    container.className = 'loadtest-collection-container';

    const item = document.createElement('div');
    item.className = 'loadtest-collection-item';
    item.dataset.collectionId = collection.id;
    item.dataset.collectionType = collection.type;

    if (collection.type === 'folder') {
      item.classList.add('folder');
    }

    if (
      collection.type === 'request' &&
      collection.request?.id === this.selectedRequestId
    ) {
      item.classList.add('selected');
    }

    const baseIndent = 10;
    const indentPerLevel = 18;
    item.style.paddingLeft = `${depth * indentPerLevel + baseIndent}px`;

    const content = document.createElement('div');
    content.className = 'loadtest-collection-content';

    if (collection.type === 'folder') {
      const isExpanded = this.expandedFolders.has(collection.id);
      const toggle = document.createElement('span');
      toggle.className = 'loadtest-folder-toggle';
      toggle.dataset.folderId = collection.id;
      toggle.textContent = isExpanded ? '▾' : '▸';
      content.appendChild(toggle);

      const icon = document.createElement('span');
      icon.className = 'loadtest-collection-icon';
      icon.innerHTML = iconHtml('folder');
      content.appendChild(icon);
    } else if (depth > 0) {
      const spacer = document.createElement('span');
      spacer.className = 'loadtest-folder-spacer';
      content.appendChild(spacer);
    }

    if (collection.type === 'request' && collection.request) {
      const methodBadge = document.createElement('span');
      methodBadge.className = 'method-badge';
      methodBadge.textContent = collection.request.method;
      content.appendChild(methodBadge);
      item.dataset.requestId = collection.request.id;
    }

    const name = document.createElement('span');
    name.className = 'loadtest-collection-name';
    name.textContent = collection.name;
    content.appendChild(name);

    item.appendChild(content);
    container.appendChild(item);

    if (
      collection.type === 'folder' &&
      this.expandedFolders.has(collection.id)
    ) {
      const children = this.collections
        .filter((child) => child.parentId === collection.id)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

      if (children.length > 0) {
        const childrenContainer = document.createElement('div');
        childrenContainer.className = 'loadtest-collection-children';
        children.forEach((child) => {
          const childElement = this.createCollectionElement(child, depth + 1);
          childrenContainer.appendChild(childElement);
        });
        container.appendChild(childrenContainer);
      }
    }

    return container;
  }

  async render(container: HTMLElement): Promise<void> {
    this.container = container;

    container.innerHTML = `
      <div class="load-test-form">
        <div class="form-main-grid">
          <div class="form-column">
            <div class="form-section compact">
              <h3>Test Configuration</h3>
              <div class="form-grid">
                <div class="form-field">
                  <label for="rpm-input">Requests per Minute</label>
                  <input type="number" id="rpm-input" min="1" max="10000" value="60" class="form-input">
                  <small class="form-help">Maximum 10,000 RPM</small>
                </div>

                <div class="form-field">
                  <label for="duration-value">Duration</label>
                  <div class="duration-input-group">
                    <input type="number" id="duration-value" min="1" value="5" class="form-input duration-value">
                    <select id="duration-unit" class="form-input duration-unit">
                      <option value="seconds">Seconds</option>
                      <option value="minutes" selected>Minutes</option>
                    </select>
                  </div>
                  <small class="form-help">1 second to 24 hours maximum</small>
                </div>

                <div class="form-field">
                  <label for="timeout-input">Request Timeout (ms)</label>
                  <input type="number" id="timeout-input" min="1000" max="300000" value="30000" class="form-input">
                  <small class="form-help">1-300 seconds</small>
                </div>
              </div>
            </div>
          </div>

          <div class="form-column">
            <div class="form-section compact">
              <div class="section-header">
                <h3>Target Request</h3>
                <button id="start-test-btn" class="btn btn-primary section-header-action" type="button">Start Load Test</button>
              </div>
              <div class="target-selector">
                <div class="radio-group">
                  <label class="radio-label">
                    <input type="radio" name="target-type" value="collection" class="target-radio">
                    <span class="radio-text">From Collections</span>
                  </label>
                  <label class="radio-label">
                    <input type="radio" name="target-type" value="adhoc" class="target-radio" checked>
                    <span class="radio-text">Ad-hoc Request</span>
                  </label>
                </div>

                  <div class="form-field loadtest-env-field">
                    <label for="loadtest-environment">Environment</label>
                    <select id="loadtest-environment" class="form-input">
                      <option value="">No Environment</option>
                    </select>
                    <small class="form-help">Resolves {{variables}} and OAuth credentials for the selected request.</small>
                  </div>
                <div id="collection-selector" class="target-option" style="display: none;">
                  <div class="loadtest-collection-picker">
                    <div class="loadtest-collection-header">
                      <div class="loadtest-collection-title">Select a request</div>
                      <div class="loadtest-collection-hint">Expand a folder to browse requests.</div>
                    </div>
                    <div id="collection-tree" class="loadtest-collections-tree"></div>
                  </div>
                </div>

                <div id="adhoc-editor" class="target-option">
                  <!-- Target editor will be rendered here -->
                </div>
              </div>
            </div>
          </div>
        </div>

        <div id="validation-errors" class="validation-errors" style="display: none;"></div>
      </div>
    `;

    this.setupEventListeners();
    this.renderTargetEditor();

    // Load collections after DOM is ready
    await this.loadCollections();
  }

  private setupEventListeners(): void {
    if (!this.container) return;

    // Target type radio buttons
    const targetRadios = this.container.querySelectorAll('.target-radio');
    targetRadios.forEach((radio) => {
      radio.addEventListener('change', (e) => {
        const target = e.target as HTMLInputElement;
        this.toggleTargetSelector(target.value);
      });
    });

    // Start test button
    const startBtn = this.container.querySelector('#start-test-btn');
    startBtn?.addEventListener('click', () => {
      this.handleStart();
    });

    // One explicit environment for both target modes.
    const environmentSelect = this.container.querySelector(
      '#loadtest-environment'
    );
    environmentSelect?.addEventListener('change', (e) => {
      this.manuallySelected = true;
      this.selectedEnvironmentId = (e.target as HTMLSelectElement).value;
      this.updateEditorVariableContext();
    });

    const collectionTree = this.container.querySelector('#collection-tree');
    collectionTree?.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const item = target.closest(
        '.loadtest-collection-item'
      ) as HTMLElement | null;
      if (!item) return;

      const collectionId = item.dataset.collectionId;
      const collectionType = item.dataset.collectionType;
      const requestId = item.dataset.requestId;

      if (!collectionId || !collectionType) return;

      if (collectionType === 'folder') {
        if (this.expandedFolders.has(collectionId)) {
          this.expandedFolders.delete(collectionId);
        } else {
          this.expandedFolders.add(collectionId);
        }
        this.renderCollectionTree();
        return;
      }

      if (collectionType === 'request' && requestId) {
        this.selectRequestFromCollections(requestId, collectionId);
      }
    });

    const collectionHeader = this.container.querySelector(
      '.loadtest-collection-header'
    );
    collectionHeader?.addEventListener('click', () => {
      this.toggleCollectionPicker();
    });

    this.container.addEventListener('input', () =>
      this.clearValidationErrors()
    );
  }

  private toggleTargetSelector(type: string): void {
    if (!this.container) return;

    const collectionSelector = this.container.querySelector(
      '#collection-selector'
    );
    const adhocEditor = this.container.querySelector('#adhoc-editor');

    if (type === 'collection') {
      collectionSelector?.setAttribute('style', 'display: block;');
      adhocEditor?.setAttribute('style', 'display: block;');
    } else {
      collectionSelector?.setAttribute('style', 'display: none;');
      adhocEditor?.setAttribute('style', 'display: block;');
    }
  }

  private renderTargetEditor(): void {
    if (!this.container) return;

    const editorContainer = this.container.querySelector('#adhoc-editor');
    if (editorContainer) {
      this.targetEditor.render(editorContainer as HTMLElement);
    }
  }

  private selectRequestFromCollections(
    requestId: string,
    collectionId: string,
    override?: ApiRequest
  ): void {
    const collection =
      this.collections.find((col) => col.id === collectionId) ??
      this.findRequestCollectionById(requestId);
    if (!collection || !collection.request) return;

    const request = override ?? collection.request;
    this.selectedRequestId = requestId;
    this.selectedCollectionId = collection.parentId || collection.id;

    // Update the header to show selected request
    if (this.container) {
      const titleEl = this.container.querySelector(
        '.loadtest-collection-title'
      );
      const hintEl = this.container.querySelector('.loadtest-collection-hint');
      if (titleEl && hintEl) {
        titleEl.textContent = collection.name;
        hintEl.textContent = 'Edits below apply to this run only.';
      }
    }

    const target = this.requestToTarget(request, this.selectedCollectionId);
    this.updateEditorVariableContext();
    this.replaceTarget(target);
    this.setCollectionPickerCollapsed(true);
    this.renderCollectionTree();
  }

  private toggleCollectionPicker(): void {
    if (!this.container) return;
    const picker = this.container.querySelector('.loadtest-collection-picker');
    if (!picker) return;
    picker.classList.toggle('is-collapsed');
  }

  private setCollectionPickerCollapsed(isCollapsed: boolean): void {
    if (!this.container) return;
    const picker = this.container.querySelector('.loadtest-collection-picker');
    if (!picker) return;
    picker.classList.toggle('is-collapsed', isCollapsed);
  }

  /**
   * Prefill the form from an external ApiRequest (e.g. the Send Options
   * menu's "Load test…" action). If a collectionId is provided and the
   * request exists in collections, we route through the saved "from
   * request" picker; otherwise we fall back to the ad-hoc editor.
   *
   * Either way the user only needs to set RPM + duration.
   */
  public prefillFromApiRequest(
    request: ApiRequest,
    collectionId?: string
  ): void {
    if (!this.container) return;

    const savedCollection =
      collectionId && request.id
        ? this.findRequestCollectionById(request.id)
        : null;

    if (savedCollection) {
      const radio = this.container.querySelector(
        'input[value="collection"]'
      ) as HTMLInputElement | null;
      if (radio) radio.checked = true;
      this.toggleTargetSelector('collection');
      this.setCollectionPickerCollapsed(false);
      this.selectRequestFromCollections(
        request.id,
        savedCollection.id,
        request
      );
    } else {
      const radio = this.container.querySelector(
        'input[value="adhoc"]'
      ) as HTMLInputElement | null;
      if (radio) radio.checked = true;
      this.toggleTargetSelector('adhoc');
      this.selectedRequestId = null;
      this.selectedCollectionId = collectionId ?? request.collectionId ?? null;
      this.replaceTarget(
        this.requestToTarget(request, this.selectedCollectionId ?? undefined)
      );
    }

    this.updateEditorVariableContext();

    // Focus the RPM input so the user's next keystroke tweaks the number
    // they actually need to set.
    const rpmInput = this.container.querySelector(
      '#rpm-input'
    ) as HTMLInputElement | null;
    rpmInput?.focus();
    rpmInput?.select();
  }

  private replaceTarget(target: LoadTestTargetAdHoc): void {
    this.setBusy(true);
    this.clearValidationErrors();
    try {
      this.targetEditor.prefillTarget(target);
      this.setBusy(false);
    } catch {
      this.renderTargetEditor();
      this.showValidationErrors([
        'Unable to import this request. Choose another target before starting.',
      ]);
    }
  }

  setBusy(busy: boolean): void {
    const start =
      this.container?.querySelector<HTMLButtonElement>('#start-test-btn');
    if (start) start.disabled = busy;
  }

  private requestToTarget(
    request: ApiRequest,
    collectionId?: string
  ): LoadTestTargetAdHoc {
    const {
      method,
      url,
      params,
      headers,
      auth,
      body,
      variables,
      soap,
      soapCerts,
      allowBodyOnBodylessMethod,
    } = request;
    return {
      kind: 'adhoc',
      method,
      url,
      params,
      headers,
      body,
      variables,
      soap,
      soapCerts,
      allowBodyOnBodylessMethod,
      collectionId,
      auth: auth
        ? {
            type: auth.type === 'api-key' ? 'apikey' : auth.type,
            data: { ...auth.config },
          }
        : { type: 'none' },
    };
  }

  private handleStart(): void {
    this.clearValidationErrors();
    const config = this.buildConfig();
    const errors = this.validateConfig(config);

    if (errors.length > 0) {
      this.showValidationErrors(errors);
      return;
    }

    if (this.onStart) {
      this.onStart(config);
    }
  }

  private buildConfig(): LoadTestConfig {
    if (!this.container) throw new Error('Form not rendered');

    const rpmInput = this.container.querySelector(
      '#rpm-input'
    ) as HTMLInputElement;
    const durationValue = this.container.querySelector(
      '#duration-value'
    ) as HTMLInputElement;
    const durationUnit = this.container.querySelector(
      '#duration-unit'
    ) as HTMLSelectElement;
    const targetType = this.container.querySelector(
      'input[name="target-type"]:checked'
    ) as HTMLInputElement;
    const timeout = this.container.querySelector(
      '#timeout-input'
    ) as HTMLInputElement;

    const rpm = rpmInput.valueAsNumber;
    const duration = durationValue.valueAsNumber;
    const durationSec = Number.isInteger(duration)
      ? duration * (durationUnit.value === 'minutes' ? 60 : 1)
      : NaN;
    const snapshot = this.targetEditor.getTarget();
    return {
      rpm,
      durationSec,
      environmentId: this.selectedEnvironmentId ?? '',
      requestTimeoutMs: timeout.valueAsNumber,
      target:
        targetType.value === 'collection' && this.selectedRequestId
          ? { kind: 'collection', requestId: this.selectedRequestId, snapshot }
          : snapshot,
    };
  }

  private validateConfig(config: LoadTestConfig): string[] {
    const errors: string[] = [];

    if (!Number.isInteger(config.rpm) || config.rpm < 1 || config.rpm > 10000) {
      errors.push('RPM must be a whole number between 1 and 10,000');
    }

    if (
      !Number.isInteger(config.durationSec) ||
      config.durationSec < 1 ||
      config.durationSec > 86400
    ) {
      errors.push('Enter a whole duration between 1 second and 24 hours');
    }

    // A run sends floor(rpm * durationSec / 60) requests. Catch configs that
    // round down to zero (e.g. 10 RPM for 1 second) here, with an actionable
    // message, instead of letting the main process reject them generically.
    if (
      config.rpm >= 1 &&
      config.durationSec >= 1 &&
      Math.floor((config.rpm * config.durationSec) / 60) < 1
    ) {
      const minRpm = Math.ceil(60 / config.durationSec);
      errors.push(
        `At ${config.rpm} RPM, a ${config.durationSec}s test would send fewer than 1 request. Increase RPM to at least ${minRpm}, or extend the duration.`
      );
    }

    if (this.container) {
      const targetType = this.container.querySelector(
        'input[name="target-type"]:checked'
      ) as HTMLInputElement;
      if (targetType?.value === 'collection' && !this.selectedRequestId) {
        errors.push('Please select a request from collections');
      }
    }

    errors.push(...this.targetEditor.validate());

    if (
      !config.requestTimeoutMs ||
      !Number.isInteger(config.requestTimeoutMs) ||
      config.requestTimeoutMs < 1000 ||
      config.requestTimeoutMs > 300000
    ) {
      errors.push('Timeout must be 1,000 to 300,000 whole milliseconds');
    }

    return errors;
  }

  showValidationErrors(errors: string[]): void {
    if (!this.container) return;

    const errorContainer = this.container.querySelector(
      '#validation-errors'
    ) as HTMLElement;
    errorContainer.replaceChildren(
      ...errors.map((message) => {
        const item = document.createElement('div');
        item.className = 'error-item';
        item.textContent = message;
        return item;
      })
    );
    errorContainer.style.display = 'block';
  }

  private clearValidationErrors(): void {
    if (!this.container) return;

    const errorContainer = this.container.querySelector(
      '#validation-errors'
    ) as HTMLElement;
    errorContainer.style.display = 'none';
    errorContainer.replaceChildren();
  }

  suspend(): void {
    this.suspended = true;
    this.targetEditor.suspend();
  }
  resume(): void {
    this.suspended = false;
    this.updateEditorVariableContext();
    this.targetEditor.resume();
  }
  destroy(): void {
    this.targetEditor.destroy();
  }

  private findRequestCollectionById(requestId: string): Collection | null {
    const findInCollections = (
      collections: Collection[]
    ): Collection | null => {
      for (const col of collections) {
        if (col.request?.id === requestId) {
          return col;
        }
        if (col.children) {
          const found = findInCollections(col.children);
          if (found) return found;
        }
      }
      return null;
    };
    return findInCollections(this.collections);
  }
}
