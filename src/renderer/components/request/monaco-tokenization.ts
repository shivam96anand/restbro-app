/**
 * Shared helpers to eliminate Monaco's "white then colored" syntax-highlight flash.
 *
 * There are two independent causes, and both are handled here:
 *
 * 1. Monaco defers syntactic tokenization to a background scheduler, so a freshly
 *    created (or freshly `setValue`-d) editor paints its text with the default
 *    (white) foreground until that async pass runs. Under main-thread contention
 *    (e.g. switching requests, or a large response arriving) that pass can be
 *    queued behind other work and lag visibly.
 *    -> `forceInitialViewportTokenization`
 *
 * 2. The grammar itself is loaded lazily, in its own chunk, the first time a
 *    model of that language exists. Until it arrives there is no tokenizer at
 *    all, so nothing can be colored.
 *    -> `warmUpMonacoLanguages`
 */

import * as monaco from 'monaco-editor';

/**
 * `forceTokenization` lives on Monaco's runtime model (ITokenizationTextModelPart)
 * but is intentionally omitted from the public `monaco.d.ts`. Narrow the shape so
 * we stay type-safe (and feature-detect it) at this boundary instead of `any`.
 */
type TokenizableModel = monaco.editor.ITextModel & {
  tokenization?: {
    forceTokenization?: (lineNumber: number) => void;
  };
};

/**
 * Upper bound on lines tokenized synchronously. A viewport is only tens of lines;
 * a few hundred covers the initial view plus scroll headroom without freezing the
 * UI thread on very large payloads.
 */
const MAX_SYNC_TOKENIZE_LINES = 500;

/**
 * Synchronously tokenize the top of the model so the next paint is already
 * themed. Call after creating an editor and after replacing its content via
 * `setValue`. Safe no-op if the runtime API is unavailable.
 */
export function forceInitialViewportTokenization(
  editor: monaco.editor.IStandaloneCodeEditor | null
): void {
  const model = editor?.getModel() as TokenizableModel | null | undefined;
  if (!model?.tokenization?.forceTokenization) return;

  const lines = Math.min(model.getLineCount(), MAX_SYNC_TOKENIZE_LINES);
  model.tokenization.forceTokenization(lines);
  // create()/setValue() may already have painted the null-tokenizer DOM.
  // Flush the updated tokens now instead of waiting for a later render frame.
  editor?.render(true);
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
