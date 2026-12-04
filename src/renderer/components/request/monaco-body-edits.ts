import type * as monaco from 'monaco-editor';

/**
 * Keep the synchronous draft callback cheap when typing into a large model.
 * Keeping the two sides of the last edit separate lets consecutive characters
 * append at the caret without extracting (or slicing) the entire document.
 */
export function observeBodyEdits(
  editor: monaco.editor.IStandaloneCodeEditor,
  onChange: (value: string) => void
): void {
  let model = editor.getModel();
  let prefix = '';
  // Read Monaco's normalized text once (including its choice of line endings).
  let suffix = editor.getValue();
  let version = model?.getVersionId();
  editor.onDidChangeModelContent((event) => {
    const nextModel = editor.getModel();
    const nextVersion = nextModel?.getVersionId();
    // Auto-closing or composition may already have advanced the model while
    // Monaco is delivering earlier notifications from the same input.
    if (nextModel === model && nextVersion === version) return;
    const [change] = event.changes;
    if (
      event.changes.length !== 1 ||
      change.rangeLength !== 0 ||
      change.text.length !== 1 ||
      event.isUndoing ||
      event.isRedoing ||
      !nextModel ||
      nextModel.getValueLength() !==
        prefix.length + suffix.length + change.text.length ||
      event.isFlush ||
      event.isEolChange ||
      nextModel !== model ||
      version === undefined ||
      event.versionId !== nextVersion ||
      event.versionId !== version + 1
    ) {
      // Multi-cursor, grouped undo/redo, model resets and newline conversions
      // are infrequent. Monaco owns the canonical result of these operations.
      prefix = '';
      suffix = editor.getValue();
    } else {
      const { rangeOffset, text } = change;
      if (rangeOffset !== prefix.length) {
        const previous = prefix + suffix;
        prefix = previous.slice(0, rangeOffset);
        suffix = previous.slice(rangeOffset);
      }
      prefix += text;
    }
    version = nextVersion;
    model = nextModel;
    onChange(prefix + suffix);
  });
}
