/**
 * Monaco-based JSON editor for request body and read-only response viewing.
 * Uses the same Monaco editor as JSON compare for a clean, professional editing experience.
 */

import * as monaco from 'monaco-editor';
import { registerVariableCompletions } from './monaco-variable-completions';
import type { VariableContext } from '../../../shared/types';
import {
  createBodyMonacoEditor,
  forceInitialViewportTokenization,
} from './monaco-tokenization';
import { JsonBodyValidation } from './json-body-validation';
import { observeBodyEdits } from './monaco-body-edits';
import { resetFoldingRanges } from './monaco-folding';
import {
  JsonValidationResult,
  parseJsonErrorOffset,
  validateJsonText,
} from './json-error-position';
import { getRestbroMonacoTheme } from '../../utils/monaco-restbro-theme';
import { getBodyFontSize } from '../../utils/body-font-size';

export interface MonacoJsonEditorOptions {
  getVariableContext?: () => VariableContext;
  container: HTMLElement;
  value: string;
  onChange: (value: string) => void;
  onValidityChange?: (valid: boolean, error?: string, empty?: boolean) => void;
  readOnly?: boolean;
  wordWrap?: boolean;
  /**
   * When true, Cmd/Ctrl+F toggles the find widget (open when hidden, close
   * when already showing) instead of Monaco's default open-only behavior.
   */
  toggleFindShortcut?: boolean;
}

export class MonacoJsonEditor {
  private editor: monaco.editor.IStandaloneCodeEditor | null = null;
  private container: HTMLElement;
  private onChange: (value: string) => void;
  private onValidityChange?: (
    valid: boolean,
    error?: string,
    empty?: boolean
  ) => void;
  private readOnly: boolean;
  private toggleFindShortcut: boolean;
  private findShortcutHandler?: (e: KeyboardEvent) => void;
  private errorDecorations: monaco.editor.IEditorDecorationsCollection | null =
    null;
  private readonly validation?: JsonBodyValidation;

  constructor(options: MonacoJsonEditorOptions) {
    this.container = options.container;
    this.onChange = options.onChange;
    this.onValidityChange = options.onValidityChange;
    this.readOnly = options.readOnly ?? false;
    this.toggleFindShortcut = options.toggleFindShortcut ?? false;

    if (!this.readOnly || this.onValidityChange) {
      this.validation = new JsonBodyValidation((result) =>
        this.reportValidation(result, result.empty)
      );
    }
    this.initialize(options.value, options.wordWrap ?? true);
    if (this.editor && options.getVariableContext) {
      registerVariableCompletions(this.editor, options.getVariableContext);
    }
  }

  private initialize(value: string, wordWrap: boolean): void {
    this.editor = createBodyMonacoEditor(this.container, {
      value,
      language: 'json',
      theme: getRestbroMonacoTheme(),
      automaticLayout: true,
      minimap: { enabled: false },
      overviewRulerBorder: false,
      scrollBeyondLastLine: false,
      scrollbar: {
        verticalScrollbarSize: 12,
        horizontalScrollbarSize: 12,
        useShadows: false,
      },
      // Copy as plain text only (no syntax-highlighted HTML on the clipboard).
      copyWithSyntaxHighlighting: false,
      fontSize: getBodyFontSize(),
      lineNumbers: 'on',
      folding: true,
      formatOnPaste: false,
      formatOnType: false,
      readOnly: this.readOnly,
      domReadOnly: this.readOnly,
      fontFamily:
        "'SF Mono', 'Cascadia Code', Monaco, Menlo, Consolas, 'Courier New', monospace",
      letterSpacing: -0.3,
      glyphMargin: false,
      lineDecorationsWidth: 0,
      lineNumbersMinChars: 1,
      wordWrap: wordWrap ? 'on' : 'off',
      tabSize: 2,
      insertSpaces: true,
      autoIndent: 'full',
      bracketPairColorization: {
        enabled: false,
      },
      padding: {
        top: 12,
        bottom: 12,
      },
    });

    // Tokenize the initial viewport synchronously so the first paint is already
    // themed (avoids Monaco's white-then-colored syntax-highlight flash).
    forceInitialViewportTokenization(this.editor);

    if (this.readOnly) {
      this.editor.onDidChangeModelContent(() => {
        const text = this.getValue();
        this.onChange(text);
        this.validation?.schedule(text);
      });
    } else {
      observeBodyEdits(this.editor, (text) => {
        this.onChange(text);
        this.validation?.schedule(text);
      });
    }
    this.validation?.schedule(value);

    if (this.toggleFindShortcut) {
      this.setupFindToggleShortcut();
    }
  }

  /**
   * Make Cmd/Ctrl+F toggle the find widget. A capture-phase listener on the
   * container preempts Monaco's own Cmd/Ctrl+F handling (which merely re-focuses
   * the find input when the widget is already open), so a second press closes
   * it. When focus is outside the editor, this never fires and the document-level
   * shortcut handler opens the widget as before.
   */
  private setupFindToggleShortcut(): void {
    this.findShortcutHandler = (e: KeyboardEvent) => {
      const isFindChord =
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key === 'f' || e.key === 'F');
      if (!isFindChord) return;
      e.preventDefault();
      e.stopPropagation();
      this.toggleFind();
    };
    this.container.addEventListener('keydown', this.findShortcutHandler, true);
  }

  private reportValidation(result: JsonValidationResult, empty: boolean): void {
    const model = this.editor?.getModel();
    if (!model) return;
    const message = result.error ?? '';
    const offset =
      parseJsonErrorOffset(message) ??
      (/unexpected end/i.test(message) ? model.getValueLength() : null);
    if (result.valid || offset === null) {
      this.errorDecorations?.clear();
      this.onValidityChange?.(
        result.valid,
        result.valid ? undefined : 'Invalid JSON',
        empty
      );
      return;
    }
    const pos = model.getPositionAt(offset);
    const start = Math.min(
      pos.column,
      Math.max(1, model.getLineMaxColumn(pos.lineNumber) - 1)
    );
    // Mark one character even for an incomplete document. Avoid exposing the
    // snippets of a request body that some JS engines include in parse errors.
    this.errorDecorations ??= this.editor!.createDecorationsCollection();
    this.errorDecorations.set([
      {
        range: new monaco.Range(
          pos.lineNumber,
          start,
          pos.lineNumber,
          start + 1
        ),
        options: {
          className: 'json-error-decoration',
          glyphMarginClassName: 'json-error-glyph',
        },
      },
    ]);
    this.onValidityChange?.(
      false,
      `Invalid JSON at line ${pos.lineNumber} column ${pos.column}`,
      false
    );
  }

  public getValue(): string {
    return this.editor?.getValue() || '';
  }

  public setValue(value: string): void {
    if (this.editor && this.editor.getValue() !== value) {
      this.editor.setValue(value);
      // Swapping content resets tokenization, so re-tokenize the viewport
      // before paint (e.g. switching requests) to avoid the white flash.
      forceInitialViewportTokenization(this.editor);
      resetFoldingRanges(this.editor);
    }
  }

  public focus(): void {
    this.editor?.focus();
  }

  public scrollToTop(): void {
    if (this.editor) {
      this.editor.setScrollPosition({ scrollTop: 0 });
    }
  }

  public async format(): Promise<boolean> {
    const editor = this.editor;
    const model = editor?.getModel();
    if (!editor || !model || this.readOnly) return false;
    const text = editor.getValue();
    if (!text.trim()) return false;
    const result = validateJsonText(text);
    if (!result.valid) {
      this.reportValidation(result, false);
      return false;
    }

    // Monaco edits whitespace in place and supplies undo and cursor mapping.
    // It preserves duplicate keys, exponent notation and oversized integers.
    const version = model.getVersionId();
    await monaco.languages.json.getWorker();
    if (
      this.editor !== editor ||
      model.isDisposed() ||
      model.getVersionId() !== version
    )
      return false;
    const action = editor.getAction('editor.action.formatDocument');
    if (!action?.isSupported()) throw new Error('JSON formatter unavailable');
    await action.run();
    return this.editor === editor;
  }

  /** Fold all regions in the editor */
  public foldAll(): void {
    if (!this.editor) return;
    this.editor.getAction('editor.foldAll')?.run();
  }

  /** Unfold all regions in the editor */
  public unfoldAll(): void {
    if (!this.editor) return;
    this.editor.getAction('editor.unfoldAll')?.run();
  }

  /** Open Monaco's built-in find widget */
  public triggerFind(): void {
    if (!this.editor) return;
    this.editor.focus();
    this.editor.getAction('actions.find')?.run();
  }

  /**
   * Toggle Monaco's built-in find widget: open + focus it when hidden, close
   * it when it's already showing. Reads the find controller's live state so it
   * stays in sync no matter how the widget was opened (icon, Cmd/Ctrl+F, Esc).
   */
  public toggleFind(): void {
    if (!this.editor) return;
    const findController = this.editor.getContribution(
      'editor.contrib.findController'
    ) as unknown as {
      getState?: () => { isRevealed?: boolean } | undefined;
      closeFindWidget?: () => void;
    } | null;

    if (findController?.getState?.()?.isRevealed) {
      findController.closeFindWidget?.();
      return;
    }

    this.editor.focus();
    this.editor.getAction('actions.find')?.run();
  }

  /** Find matches in the model (for external search bars) */
  public findMatches(query: string): monaco.editor.FindMatch[] {
    if (!this.editor || !query) return [];
    const model = this.editor.getModel();
    if (!model) return [];
    return model.findMatches(query, true, false, false, null, true);
  }

  /** Scroll to the bottom of the editor */
  public scrollToBottom(): void {
    if (!this.editor) return;
    const model = this.editor.getModel();
    if (!model) return;
    const lineCount = model.getLineCount();
    this.editor.revealLine(lineCount);
  }

  /** Get the underlying Monaco editor instance */
  public getEditor(): monaco.editor.IStandaloneCodeEditor | null {
    return this.editor;
  }

  /** Toggle soft word wrapping. */
  public setWordWrap(on: boolean): void {
    this.editor?.updateOptions({ wordWrap: on ? 'on' : 'off' });
  }

  /** Set the editor font size (px). */
  public setFontSize(px: number): void {
    this.editor?.updateOptions({ fontSize: px });
  }

  /** Current editor font size (px). */
  public getFontSize(): number {
    if (!this.editor) return 12;
    return (
      (this.editor.getOption(monaco.editor.EditorOption.fontSize) as number) ??
      12
    );
  }

  /** Capture the editor view state (cursor/scroll/contributions). */
  public saveViewState(): monaco.editor.ICodeEditorViewState | null {
    return this.editor?.saveViewState() ?? null;
  }

  /** Restore a previously captured editor view state. */
  public restoreViewState(state: Record<string, unknown>): void {
    if (!this.editor) return;
    this.editor.restoreViewState(
      state as unknown as monaco.editor.ICodeEditorViewState
    );
    forceInitialViewportTokenization(this.editor);
  }

  public dispose(): void {
    this.validation?.dispose();
    if (this.findShortcutHandler) {
      this.container.removeEventListener(
        'keydown',
        this.findShortcutHandler,
        true
      );
      this.findShortcutHandler = undefined;
    }
    if (this.editor) {
      this.editor.dispose();
      this.editor = null;
    }
    this.errorDecorations = null;
  }
}
