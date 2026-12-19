import * as monaco from 'monaco-editor';

/** A pretty response can have 300K short lines while still being only a few
 * megabytes. Keep the grammar on for that case. Monaco fixes this flag at
 * model creation; restore the standalone default for unrelated future models.
 * Above Monaco's 20 MiB size threshold its memory protections still apply. */
export function createBodyMonacoEditor(
  container: HTMLElement,
  options: monaco.editor.IStandaloneEditorConstructionOptions & {
    value: string;
  }
): monaco.editor.IStandaloneCodeEditor {
  const length = options.value.length;
  const keepGrammar = length >= 300_000 && length <= 20 * 1024 * 1024;
  const largeJson = options.language === 'json' && length >= 128 * 1024;
  const observeVisibleSize =
    largeJson && options.readOnly && options.automaticLayout;
  const editor = monaco.editor.create(container, {
    ...options,
    ...(keepGrammar && { largeFileOptimizations: false }),
    // Sticky scroll requests a full symbol tree on every fold/unfold. Even
    // cancelled requests deliver that tree to the renderer after tab close.
    ...(largeJson && { stickyScroll: { enabled: false } }),
    ...(largeJson &&
      options.readOnly && {
        automaticLayout: false,
        links: false,
        colorDecorators: false,
        minimap: {
          ...options.minimap,
          showMarkSectionHeaders: false,
          showRegionSectionHeaders: false,
        },
      }),
    ...(options.readOnly && {
      unicodeHighlight: {
        ambiguousCharacters: false,
        invisibleCharacters: false,
        nonBasicASCII: false,
      },
    }),
  });
  if (observeVisibleSize) {
    // A suspended Pretty view is detached. Monaco treats its 0px width as
    // 5px and rewraps every line twice, once on detach and again on restore.
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height && container.isConnected)
        editor.layout({ width, height });
    });
    observer.observe(container);
    editor.onDidDispose(() => observer.disconnect());
  }
  if (keepGrammar) editor.updateOptions({ largeFileOptimizations: true });
  if (options.readOnly) {
    // An empty readOnlyMessage still opens a widget. Unsubscribe the
    // built-in edit warning for this viewer while keeping find/copy active.
    editor
      .getContribution('editor.contrib.readOnlyMessageController')
      ?.dispose();
  }
  return editor;
}

// Monaco 0.52 exposes these hooks on runtime standalone editors/models.
type ViewportEditor = monaco.editor.ICodeEditor & {
  handleInitialized?: () => void;
};
type TokenizableModel = monaco.editor.ITextModel & {
  tokenization?: { forceTokenization?: (lineNumber: number) => void };
};

/**
 * Render with the current viewport's grammar tokens in this turn. Monaco's
 * stabilized-viewport hook can jump over off-screen lines, including folds.
 * Its single-line fast path can leave the first line to the idle tokenizer.
 */
export function forceInitialViewportTokenization(
  editor: ViewportEditor | null
): void {
  const model = editor?.getModel() as TokenizableModel | null | undefined;
  if (!editor || !model) return;
  editor.handleInitialized?.();
  const ranges = editor.getVisibleRanges();
  const end = ranges[0]?.endLineNumber ?? 1;
  if ((ranges[0]?.startLineNumber ?? 1) === 1 && end <= 200) {
    model.tokenization?.forceTokenization?.(end);
  }
  editor.render(true);
}

let warmUpPromise: Promise<void> | null = null;

/**
 * JSON registers its tokenizer only after a model triggers onLanguage and the
 * JSON mode module loads. colorize() alone returns uncolored text when no
 * provider has been registered, so it is not a readiness signal for JSON.
 * getWorker() awaits that same mode module (without starting a worker).
 * XML uses a lazy token-provider factory, which colorize() does await.
 */
export function warmUpMonacoLanguages(): Promise<void> {
  warmUpPromise ??= Promise.all([
    (async () => {
      const model = monaco.editor.createModel('', 'json');
      try {
        await monaco.languages.json.getWorker();
        await monaco.editor.colorize('{}', 'json', {});
      } finally {
        model.dispose();
      }
    })(),
    monaco.editor.colorize('<root/>', 'xml', {}),
  ]).then(() => undefined);
  return warmUpPromise;
}
