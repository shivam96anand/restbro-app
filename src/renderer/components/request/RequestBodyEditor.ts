import {
  attachThemedSelect,
  type ThemedSelectController,
} from '../../utils/themed-select';
import { requestBodyTemplate } from './request-body-template';
import { addVariableTooltips } from './variable-helper';
import type {
  ApiRequest,
  Environment,
  FormDataField,
} from '../../../shared/types';
import { MonacoJsonEditor } from './MonacoJsonEditor';
import { MonacoXmlEditor } from './MonacoXmlEditor';
import { setupAutocomplete } from './variable-autocomplete';
import { showFontSizeIndicator } from '../../utils/font-size-indicator';
import {
  BODY_FONT_SIZE_CHANGED_EVENT,
  clampBodyFontSize,
  getBodyFontSize,
  setBodyFontSize,
} from '../../utils/body-font-size';

type Body = NonNullable<ApiRequest['body']>;
type BodyType = Body['type'];
type BodyFormat = NonNullable<Body['format']>;

// The line-height ratio keeps the syntax-highlight overlay aligned with the
// textarea as the font size changes.
const BODY_LINE_HEIGHT_RATIO = 16 / 12;

export interface RequestBodyEditorEvents {
  onBodyChange: (body: Body) => void;
  onContentTypeChange?: (contentType: string | null | undefined) => void;
  onStatusUpdate: (
    type: 'info' | 'success' | 'warning' | 'error',
    message: string
  ) => void;
}

export class RequestBodyEditor {
  private container: HTMLElement;
  private events: RequestBodyEditorEvents;
  private currentBodyType: BodyType = 'none';
  private currentFormat: BodyFormat = 'json';
  private activeEnvironment?: Environment;
  private globals?: { variables: Record<string, string> };
  private folderVars?: Record<string, string>;
  private textarea!: HTMLTextAreaElement;
  private overlay!: HTMLElement;
  private highlightTimer?: ReturnType<typeof setTimeout>;
  private readonly listeners = new AbortController();
  private monacoEditor: MonacoJsonEditor | null = null;
  private monacoXmlEditor: MonacoXmlEditor | null = null;
  private forcedContentType?: string;
  private formDataFields: FormDataField[] = [];
  private bodySelectController?: ThemedSelectController;
  private fieldSelectControllers: ThemedSelectController[] = [];
  /** Current request-body editor font size in px (shared by all editors). */
  private currentFontSize = getBodyFontSize();
  /**
   * Depth counter for programmatic load operations (setBody / clear / clearEditors).
   * While > 0, all onBodyChange / onContentTypeChange callbacks are suppressed so
   * loading one request's body cannot overwrite another request in the collection.
   */
  private loadingDepth = 0;
  private bodyVersion = 0;
  private readonly formatContentTypes: Record<BodyFormat, string> = {
    json: 'application/json',
    xml: 'application/xml',
    yaml: 'application/x-yaml',
    text: 'text/plain',
    'form-urlencoded': 'application/x-www-form-urlencoded',
    'form-data': 'multipart/form-data',
  };

  constructor(container: HTMLElement, events: RequestBodyEditorEvents) {
    this.container = container;
    this.events = events;
    this.initialize();
  }

  /**
   * Signal the start of a programmatic load operation.
   * Increments a depth counter so nested calls (e.g. clearEditors → clear)
   * are handled correctly. All onBodyChange / onContentTypeChange events are
   * suppressed until the matching endLoad() call.
   */
  public beginLoad(): void {
    if (this.loadingDepth === 0) this.bodyVersion++;
    this.loadingDepth++;
  }

  /** Signal the end of a programmatic load operation. */
  public endLoad(): void {
    if (this.loadingDepth > 0) this.loadingDepth--;
  }

  private get isLoadingBody(): boolean {
    return this.loadingDepth > 0;
  }

  public setVariableContext(
    activeEnvironment: Environment | undefined,
    globals: { variables: Record<string, string> },
    folderVars?: Record<string, string>
  ): void {
    this.activeEnvironment = activeEnvironment;
    this.globals = globals;
    this.folderVars = folderVars;

    addVariableTooltips(this.textarea, activeEnvironment, globals, folderVars);
    setupAutocomplete(this.textarea, this.getVariableContext);
    this.updateHighlighting();
  }

  private readonly getVariableContext = () => ({
    activeEnvironment: this.activeEnvironment,
    globals: this.globals ?? { variables: {} },
    folderVars: this.folderVars ?? {},
  });

  private initialize(): void {
    this.setupDOM();
    this.textarea = this.container.querySelector('#request-body')!;
    this.overlay = this.container.querySelector('#syntax-highlight-overlay')!;
    this.setupEventListeners();
  }

  private setupDOM(): void {
    this.container.innerHTML = requestBodyTemplate;
    const select =
      this.container.querySelector<HTMLSelectElement>('#body-type-select');
    if (select) this.bodySelectController = attachThemedSelect(select);
  }

  private setupEventListeners(): void {
    // Body type selector
    const bodyTypeSelect = this.container.querySelector(
      '#body-type-select'
    ) as HTMLSelectElement;
    if (bodyTypeSelect) {
      bodyTypeSelect.addEventListener('change', (e) => {
        const target = e.target as HTMLSelectElement;
        const selection = target.value as BodyFormat | 'none';
        this.handleBodySelectionChange(selection);
        // A themed menu restores focus to its trigger when it closes.
        if (selection !== 'none' && selection !== 'form-data') {
          queueMicrotask(() => {
            if (
              document.activeElement === target &&
              target.value === selection
            ) {
              this.focusEditor();
            }
          });
        }
      });
    }

    const optIn = this.container.querySelector(
      '#body-method-optin'
    ) as HTMLInputElement | null;
    optIn?.addEventListener('change', () => {
      document.dispatchEvent(
        new CustomEvent('body-on-bodyless-method-toggled', {
          detail: { allow: optIn.checked },
        })
      );
      this.refreshMethodWarning();
    });

    const { signal } = this.listeners;
    this.container.addEventListener(
      'keydown',
      (e) => {
        if (
          !e.altKey ||
          !e.shiftKey ||
          e.metaKey ||
          e.ctrlKey ||
          e.code !== 'KeyF' ||
          e.isComposing
        )
          return;
        if (!this.monacoEditor && !this.monacoXmlEditor) return;
        e.preventDefault();
        e.stopPropagation();
        void this.formatBody();
      },
      { capture: true, signal }
    );
    document.addEventListener(
      'request-method-changed',
      () => this.refreshMethodWarning(),
      { signal }
    );

    this.textarea.addEventListener('input', () => {
      this.emitTextChange(this.textarea.value);
      this.scheduleHighlighting();
    });
    this.textarea.addEventListener('scroll', () => this.syncScroll());

    // Format button (JSON + XML)
    const formatBtn = this.container.querySelector('#body-format-btn');
    if (formatBtn) {
      formatBtn.addEventListener('click', () => this.formatBody());
    }

    // Font size controls (A- / A+)
    this.container
      .querySelector('#body-font-dec')
      ?.addEventListener('click', () => this.adjustFontSize(-1));
    this.container
      .querySelector('#body-font-inc')
      ?.addEventListener('click', () => this.adjustFontSize(1));

    // Form data add button
    const addBtn = this.container.querySelector('#form-data-add-btn');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        this.addFormDataField({
          key: '',
          value: '',
          type: 'text',
          enabled: true,
        });
        this.renderFormDataFields(this.formDataFields.length - 1);
        this.emitFormDataChange();
      });
    }

    document.addEventListener(
      BODY_FONT_SIZE_CHANGED_EVENT,
      (e) => {
        const next = (e as CustomEvent).detail?.fontSize;
        if (typeof next !== 'number' || next === this.currentFontSize) return;
        this.currentFontSize = next;
        this.applyFontSize();
      },
      { signal }
    );
  }

  private disposeMonaco(): void {
    this.monacoEditor?.dispose();
    this.monacoXmlEditor?.dispose();
    this.monacoEditor = null;
    this.monacoXmlEditor = null;
  }

  private readText(): string {
    return (
      this.monacoEditor?.getValue() ??
      this.monacoXmlEditor?.getValue() ??
      this.textarea.value
    );
  }

  /**
   * A request load supplies its own text, including an intentionally empty body.
   * An explicit format change carries the current draft across verbatim.
   */
  private handleBodySelectionChange(
    selection: BodyFormat | 'none',
    loadedText?: string
  ): void {
    const text = loadedText ?? this.readText();
    this.disposeMonaco();
    this.clearHighlighting();
    this.showJsonStatus(true, undefined, true);
    const structured = selection === 'json' || selection === 'xml';
    const editable = selection !== 'none' && selection !== 'form-data';
    const monacoContainer = this.container.querySelector<HTMLElement>(
      '#monaco-json-editor'
    )!;
    const editorContainer = this.container.querySelector<HTMLElement>(
      '#body-editor-container'
    )!;
    editorContainer.style.display = editable ? 'flex' : 'none';
    editorContainer.dataset.format = selection;
    this.container.querySelector<HTMLElement>(
      '#form-data-container'
    )!.style.display = selection === 'form-data' ? 'flex' : 'none';
    monacoContainer.style.display = structured ? 'block' : 'none';
    this.textarea.style.display = structured ? 'none' : 'block';
    this.currentFormat = selection === 'none' ? 'json' : selection;
    this.currentBodyType =
      selection === 'xml' || selection === 'text' || selection === 'yaml'
        ? 'raw'
        : selection;
    this.setFormatButtonVisible(structured);
    this.setFontControlsVisible(editable);

    const startJsonObject =
      selection === 'json' && loadedText === undefined && text === '';
    const content = startJsonObject ? '{\n  \n}' : text;
    // The inactive textarea never mirrors a live Monaco document.
    this.textarea.value = structured ? '' : content;
    if (selection === 'json') {
      this.monacoEditor = new MonacoJsonEditor({
        container: monacoContainer,
        getVariableContext: this.getVariableContext,
        value: content,
        onChange: (value) => this.emitTextChange(value),
        onValidityChange: (valid, error, empty) =>
          this.showJsonStatus(valid, error, empty),
      });
      if (startJsonObject) {
        this.monacoEditor
          .getEditor()
          ?.setPosition({ lineNumber: 2, column: 3 });
      }
    } else if (selection === 'xml') {
      this.monacoXmlEditor = new MonacoXmlEditor({
        container: monacoContainer,
        getVariableContext: this.getVariableContext,
        value: content,
        onChange: (value) => this.emitTextChange(value),
      });
    } else if (selection === 'form-data') {
      if (!this.formDataFields.length) {
        this.formDataFields.push({
          key: '',
          value: '',
          type: 'text',
          enabled: true,
        });
      }
      this.renderFormDataFields();
    } else if (editable) {
      this.textarea.placeholder =
        selection === 'form-urlencoded'
          ? 'key1=value1&key2=value2'
          : selection === 'yaml'
            ? 'Enter YAML'
            : 'Enter request body';
      this.updateHighlighting();
    }

    if (editable) this.applyFontSize();
    this.refreshMethodWarning();
    if (this.isLoadingBody) return;
    if (selection === 'form-data') this.emitFormDataChange();
    else this.emitTextChange(selection === 'none' ? '' : content);
    this.events.onContentTypeChange?.(this.getCurrentContentType() ?? null);
  }

  private emitTextChange(content: string): void {
    if (this.isLoadingBody) return;
    this.events.onBodyChange({
      type: this.currentBodyType,
      content,
      format: this.currentFormat,
      contentType: this.getCurrentContentType(),
    });
  }

  private showJsonStatus(valid: boolean, error?: string, empty = false): void {
    const status = this.container.querySelector<HTMLElement>('#body-status');
    if (!status) return;
    const location = error?.match(/line (\d+) column (\d+)/i);
    const message = empty
      ? ''
      : valid
        ? 'Valid JSON'
        : location
          ? `Invalid JSON · Line ${location[1]}, column ${location[2]}`
          : 'Invalid JSON';
    if (status.textContent !== message) {
      status.textContent = message;
      status.classList.toggle('invalid', !empty && !valid);
      status.classList.toggle('valid', !empty && valid);
    }
  }

  private setFormatButtonVisible(visible: boolean): void {
    const formatBtn = this.container.querySelector(
      '#body-format-btn'
    ) as HTMLElement | null;
    if (!formatBtn) return;
    formatBtn.style.display = visible ? '' : 'none';
    if (visible) {
      const label = this.currentFormat === 'xml' ? 'Format XML' : 'Format JSON';
      const shortcut = /Mac/.test(navigator.platform) ? '⇧⌥F' : 'Shift+Alt+F';
      formatBtn.title = `${label} (${shortcut})`;
      formatBtn.setAttribute('aria-keyshortcuts', 'Shift+Alt+F');
      formatBtn.setAttribute('aria-label', label);
    }
  }

  private setFontControlsVisible(visible: boolean): void {
    const controls = this.container.querySelector(
      '#body-font-controls'
    ) as HTMLElement | null;
    if (controls) {
      controls.style.display = visible ? '' : 'none';
    }
  }

  /** Nudge the editor font size within [MIN, MAX] and re-apply it. */
  private adjustFontSize(delta: number): void {
    const next = clampBodyFontSize(this.currentFontSize + delta);
    if (next === this.currentFontSize) return;
    setBodyFontSize(next);
    showFontSizeIndicator(
      this.container.querySelector<HTMLElement>('#body-editor-container'),
      next
    );
  }

  /**
   * Push the current font size to whichever editor is active (Monaco JSON,
   * Monaco XML, or the fallback textarea + its highlight overlay). Called after
   * every editor switch so the chosen size persists across format changes.
   */
  private applyFontSize(): void {
    this.monacoEditor?.setFontSize(this.currentFontSize);
    this.monacoXmlEditor?.setFontSize(this.currentFontSize);

    const lineHeight = Math.round(
      this.currentFontSize * BODY_LINE_HEIGHT_RATIO
    );
    for (const element of [this.textarea, this.overlay]) {
      element.style.fontSize = `${this.currentFontSize}px`;
      element.style.lineHeight = `${lineHeight}px`;
    }
  }

  /** Format the current body based on its format (JSON or XML). */
  public async formatBody(): Promise<void> {
    const editor = this.monacoEditor ?? this.monacoXmlEditor;
    if (!editor) return;
    const language = this.currentFormat === 'json' ? 'JSON' : 'XML';
    editor.focus();
    if (!editor.getValue().trim()) {
      this.events.onStatusUpdate('warning', `No ${language} to format`);
      return;
    }
    let formatted: boolean;
    try {
      formatted = await editor.format();
    } catch {
      if (editor === this.monacoEditor || editor === this.monacoXmlEditor) {
        this.events.onStatusUpdate(
          'error',
          `Could not format the ${language} body`
        );
      }
      return;
    }
    if (editor !== this.monacoEditor && editor !== this.monacoXmlEditor) return;
    if (formatted) {
      this.events.onStatusUpdate('success', `${language} formatted`);
    } else {
      this.events.onStatusUpdate(
        'error',
        `Fix the ${language} syntax before formatting`
      );
    }
  }

  // Public methods for external control
  public setBody(body: Body): void {
    this.beginLoad();
    try {
      const selection = body.type === 'none' ? 'none' : this.inferFormat(body);
      this.formDataFields =
        body.formDataFields?.map((field) => ({ ...field })) ?? [];
      this.container.querySelector<HTMLSelectElement>(
        '#body-type-select'
      )!.value = selection;
      this.handleBodySelectionChange(selection, body.content ?? '');
    } finally {
      this.endLoad();
    }
  }

  /** Reflect the saved per-request opt-in when a request is loaded. */
  public setAllowBodyOnBodylessMethod(allow: boolean): void {
    const optIn = this.container.querySelector(
      '#body-method-optin'
    ) as HTMLInputElement | null;
    if (optIn) optIn.checked = allow === true;
    this.refreshMethodWarning();
  }

  /**
   * GET/HEAD have no defined body semantics; many proxies and servers drop or
   * reject one, so we warn and withhold it unless the user opts in.
   */
  private refreshMethodWarning(): void {
    const banner = this.container.querySelector(
      '#body-method-warning'
    ) as HTMLElement | null;
    if (!banner) return;

    const methodSelect = document.getElementById(
      'request-method'
    ) as HTMLSelectElement | null;
    const method = (methodSelect?.value || 'GET').toUpperCase();
    const isBodyless = method === 'GET' || method === 'HEAD';
    const hasContent = this.currentBodyType !== 'none';

    if (!isBodyless || !hasContent) {
      banner.style.display = 'none';
      return;
    }

    const optIn = banner.querySelector(
      '#body-method-optin'
    ) as HTMLInputElement | null;
    const text = banner.querySelector(
      '.body-method-warning__text'
    ) as HTMLElement | null;
    if (text) {
      text.textContent = optIn?.checked
        ? `${method} requests will send this body. Many servers and proxies reject or ignore it.`
        : `${method} requests have no body. This body will not be sent.`;
    }
    banner.style.display = '';
  }

  public getBody(): Body {
    if (this.currentBodyType === 'form-data') {
      return {
        type: 'form-data',
        content: '',
        format: 'form-data',
        contentType: this.getCurrentContentType() || undefined,
        formDataFields: this.formDataFields.map((f) => ({ ...f })),
      };
    }

    return {
      type: this.currentBodyType,
      content: this.currentBodyType === 'none' ? '' : this.readText(),
      format: this.currentFormat,
      contentType: this.getCurrentContentType() || undefined,
    };
  }

  public clear(): void {
    this.setBody({ type: 'none', content: '' });
  }

  public setForcedContentType(contentType?: string): void {
    this.forcedContentType = contentType;
    if (!this.isLoadingBody) {
      this.events.onBodyChange(this.getBody());
    }
  }

  public focusEditor(): void {
    if (this.monacoEditor) {
      this.monacoEditor.focus();
      return;
    }
    if (this.monacoXmlEditor) {
      this.monacoXmlEditor.focus();
      return;
    }

    const bodyEditor = this.container.querySelector(
      '#request-body'
    ) as HTMLTextAreaElement | null;
    bodyEditor?.focus();
  }

  public destroy(): void {
    this.bodySelectController?.destroy();
    this.fieldSelectControllers.forEach((controller) => controller.destroy());
    this.fieldSelectControllers = [];
    this.bodyVersion++;
    this.listeners.abort();
    this.disposeMonaco();
    this.clearHighlighting();
  }

  // --- Form Data field management ---

  private addFormDataField(field: FormDataField): void {
    this.formDataFields.push(field);
  }

  private removeFormDataField(index: number): void {
    this.formDataFields.splice(index, 1);
    this.renderFormDataFields(Math.min(index, this.formDataFields.length - 1));
    this.emitFormDataChange();
  }

  private emitFormDataChange(): void {
    if (this.isLoadingBody) return;
    this.events.onBodyChange({
      type: 'form-data',
      content: '',
      format: 'form-data',
      contentType: this.getCurrentContentType(),
      formDataFields: this.formDataFields.map((f) => ({ ...f })),
    });
  }

  private renderFormDataFields(focusIndex?: number): void {
    const container = this.container.querySelector(
      '#form-data-fields'
    ) as HTMLElement;
    if (!container) return;

    this.fieldSelectControllers.forEach((controller) => controller.destroy());
    this.fieldSelectControllers = [];
    container.innerHTML = '';

    this.formDataFields.forEach((field, index) => {
      const row = document.createElement('div');
      row.className = 'form-data-row';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', `Field ${index + 1}`);

      // Enable checkbox
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = field.enabled;
      checkbox.setAttribute('aria-label', `Include field ${index + 1}`);
      checkbox.className = 'form-data-checkbox';
      checkbox.addEventListener('change', () => {
        this.formDataFields[index].enabled = checkbox.checked;
        this.emitFormDataChange();
      });

      // Key input
      const keyInput = document.createElement('input');
      keyInput.type = 'text';
      keyInput.className = 'form-data-key';
      keyInput.placeholder = 'Key';
      keyInput.setAttribute('aria-label', `Field ${index + 1} key`);
      keyInput.value = field.key;
      setupAutocomplete(keyInput, this.getVariableContext);
      keyInput.addEventListener('input', () => {
        this.formDataFields[index].key = keyInput.value;
        this.emitFormDataChange();
      });

      // Type selector
      const typeSelect = document.createElement('select');
      typeSelect.className = 'form-data-type-select';
      const textOpt = document.createElement('option');
      textOpt.value = 'text';
      textOpt.textContent = 'Text';
      const fileOpt = document.createElement('option');
      fileOpt.value = 'file';
      fileOpt.textContent = 'File';
      typeSelect.appendChild(textOpt);
      typeSelect.appendChild(fileOpt);
      typeSelect.value = field.type;
      typeSelect.setAttribute('aria-label', `Field ${index + 1} type`);
      this.fieldSelectControllers.push(attachThemedSelect(typeSelect));

      // Value area — text input or file picker
      const valueContainer = document.createElement('div');
      valueContainer.className = 'form-data-value-container';
      this.renderValueField(valueContainer, field, index);

      typeSelect.addEventListener('change', () => {
        const newType = typeSelect.value as 'text' | 'file';
        this.formDataFields[index].type = newType;
        this.formDataFields[index].value = '';
        this.formDataFields[index].fileName = undefined;
        this.formDataFields[index].contentType = undefined;
        this.renderValueField(
          valueContainer,
          this.formDataFields[index],
          index
        );
        this.emitFormDataChange();
      });

      // Delete button
      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'form-data-delete-btn';
      deleteBtn.textContent = '×';
      deleteBtn.title = 'Remove field';
      deleteBtn.setAttribute('aria-label', `Remove field ${index + 1}`);
      deleteBtn.addEventListener('click', () => {
        this.removeFormDataField(index);
      });

      row.appendChild(checkbox);
      row.appendChild(keyInput);
      row.appendChild(typeSelect);
      row.appendChild(valueContainer);
      row.appendChild(deleteBtn);
      container.appendChild(row);
    });
    if (focusIndex !== undefined) {
      const nextKey =
        container.children[focusIndex]?.querySelector<HTMLInputElement>(
          '.form-data-key'
        );
      const target =
        nextKey ??
        this.container.querySelector<HTMLButtonElement>('#form-data-add-btn');
      target?.focus();
    }
  }

  private renderValueField(
    container: HTMLElement,
    field: FormDataField,
    index: number
  ): void {
    container.innerHTML = '';

    if (field.type === 'text') {
      const valueInput = document.createElement('input');
      valueInput.type = 'text';
      valueInput.className = 'form-data-value';
      valueInput.placeholder = 'Value';
      valueInput.setAttribute('aria-label', `Field ${index + 1} value`);
      valueInput.value = field.value;
      setupAutocomplete(valueInput, this.getVariableContext);
      valueInput.addEventListener('input', () => {
        this.formDataFields[index].value = valueInput.value;
        this.emitFormDataChange();
      });
      container.appendChild(valueInput);
    } else {
      // File type
      const fileBtn = document.createElement('button');
      fileBtn.type = 'button';
      fileBtn.className = 'form-data-file-btn';
      fileBtn.textContent = field.fileName || 'Choose File';
      const hint = document.createElement('span');
      hint.className = 'form-data-file-hint';
      hint.textContent = field.contentType || '';
      if (field.fileName) {
        fileBtn.classList.add('has-file');
      }

      let fileSelection = 0;
      fileBtn.addEventListener('click', async () => {
        const selection = ++fileSelection;
        const version = this.bodyVersion;
        try {
          const result = await (window as any).restbro.files.pickForUpload();
          if (
            version !== this.bodyVersion ||
            selection !== fileSelection ||
            !fileBtn.isConnected ||
            this.formDataFields[index] !== field ||
            field.type !== 'file'
          )
            return;
          if (!result.canceled && result.filePath) {
            this.formDataFields[index].value = result.filePath;
            this.formDataFields[index].fileName = result.fileName;
            this.formDataFields[index].contentType = result.contentType;
            fileBtn.textContent = result.fileName;
            fileBtn.classList.add('has-file');
            hint.textContent = result.contentType || '';
            this.emitFormDataChange();
          }
        } catch (err) {
          console.error('Failed to pick file:', err);
        }
      });

      container.append(fileBtn, hint);
    }
  }

  private getCurrentContentType(): string | undefined {
    if (this.currentBodyType === 'none') {
      return undefined;
    }
    if (this.forcedContentType) {
      return this.forcedContentType;
    }
    return this.formatContentTypes[this.currentFormat] || undefined;
  }

  private inferFormat(body: Body): BodyFormat {
    if (body.format) {
      return body.format;
    }

    const normalizedContentType =
      body.contentType?.toLowerCase().split(';')[0] || '';
    switch (normalizedContentType) {
      case 'application/json':
        return 'json';
      case 'application/xml':
      case 'text/xml':
      case 'application/soap+xml':
        return 'xml';
      case 'application/x-yaml':
      case 'text/yaml':
        return 'yaml';
      case 'text/plain':
        return 'text';
      case 'application/x-www-form-urlencoded':
        return 'form-urlencoded';
      default:
        break;
    }

    if (body.type === 'json') {
      return 'json';
    }

    if (body.type === 'form-urlencoded') {
      return 'form-urlencoded';
    }

    if (body.type === 'form-data') {
      return 'form-data';
    }

    return 'text';
  }

  private clearHighlighting(): void {
    clearTimeout(this.highlightTimer);
    if (this.overlay.style.display !== 'block') return;
    this.overlay.style.display = 'none';
    this.overlay.textContent = '';
    this.textarea.classList.remove('has-syntax-highlighting');
  }

  private scheduleHighlighting(): void {
    // While typing, show the native text immediately, including IME composition.
    // Rebuild the optional variable overlay only after a pause.
    this.clearHighlighting();
    this.highlightTimer = setTimeout(() => this.updateHighlighting(), 180);
  }

  private updateHighlighting(): void {
    this.clearHighlighting();
    if (
      this.currentBodyType !== 'raw' &&
      this.currentBodyType !== 'form-urlencoded'
    )
      return;
    if (this.monacoXmlEditor || !this.globals) return;
    const text = this.textarea.value;
    // A full duplicate DOM surface is expensive for pasted logs or documents.
    if (text.length > 128 * 1024 || !text.includes('{{')) return;

    const matches = text.matchAll(/\{\{([^{}]+)\}\}/g);
    const fragment = document.createDocumentFragment();
    let offset = 0;
    for (const match of matches) {
      fragment.append(text.slice(offset, match.index));
      const mark = document.createElement('span');
      mark.className = 'json-variable';
      mark.textContent = match[0];
      fragment.append(mark);
      offset = match.index + match[0].length;
    }
    if (!offset) return;
    fragment.append(text.slice(offset));
    this.overlay.replaceChildren(fragment);
    this.overlay.style.display = 'block';
    this.textarea.classList.add('has-syntax-highlighting');
    this.syncScroll();
  }

  private syncScroll(): void {
    if (this.overlay.style.display !== 'block') return;
    this.overlay.scrollTop = this.textarea.scrollTop;
    this.overlay.scrollLeft = this.textarea.scrollLeft;
  }
}
