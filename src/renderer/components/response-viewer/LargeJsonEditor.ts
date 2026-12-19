import {
  foldEffect,
  foldGutter,
  foldKeymap,
  foldService,
  foldedRanges,
  unfoldAll,
} from '@codemirror/language';
import { StateEffect } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { PrettyJsonLayout } from './pretty-json-layout';
import { RawResponseEditor } from './RawResponseEditor';
import type { ResponseTextClient } from './response-text-client';

/** The same viewport rendering and worker search as Raw, with indexed
 * folding and a saved position for the formatted document. */
export class LargeJsonEditor extends RawResponseEditor {
  private onCursor?: (offset: number) => void;

  constructor(
    host: HTMLElement,
    private readonly pretty: PrettyJsonLayout,
    client: ResponseTextClient,
    wrap: boolean,
    fontSize: number
  ) {
    super(host, pretty, client, wrap, fontSize, 'json');
    host.classList.add('pretty-json-editor');
    this.view.dispatch({
      effects: StateEffect.appendConfig.of([
        lineNumbers({
          formatNumber: (n, state) => {
            // Continuation rows of a single long value share its line number.
            if (state.doc === pretty.doc || n > state.doc.lines)
              return String(n);
            const pos = this.layout.toSource(state.doc.line(n).from);
            const line = pretty.doc.lineAt(pos);
            return line.from === pos ? String(line.number) : '';
          },
        }),
        foldService.of((_, __, end) =>
          this.displayFold(this.layout.toSource(end))
        ),
        foldGutter(),
        keymap.of(foldKeymap),
        EditorView.updateListener.of((update) => {
          if (update.selectionSet)
            this.onCursor?.(
              this.layout.toSource(update.state.selection.main.head)
            );
        }),
      ]),
    });
  }

  trackCursor(update: (offset: number) => void): () => void {
    this.onCursor = update;
    update(this.layout.toSource(this.view.state.selection.main.head));
    return () => {
      this.onCursor = undefined;
    };
  }

  private displayFold(offset: number): { from: number; to: number } | null {
    const range = this.pretty.foldAt(offset);
    return (
      range && {
        from: this.layout.toDisplay(range.from),
        to: this.layout.toDisplay(range.to),
      }
    );
  }

  override setWordWrap(on: boolean): void {
    const old = this.layout;
    if (!old.hasLongLines || (old.doc !== this.pretty.doc) === on)
      return super.setWordWrap(on);
    const state = this.saveViewState();
    super.setWordWrap(on);
    this.restoreViewState(state);
  }

  foldAll(): void {
    // One valid JSON document has at most one top-level range.
    const root = this.displayFold(this.pretty.doc.line(1).to);
    if (root)
      this.view.dispatch({
        effects: foldEffect.of(root),
        selection: { anchor: 0 },
      });
  }
  unfoldAll(): void {
    unfoldAll(this.view);
  }
  saveViewState(): Record<string, unknown> {
    const selection = this.view.state.selection.main;
    const anchor = this.layout.toSource(selection.anchor);
    const head = this.layout.toSource(selection.head);
    const folds: number[] = [];
    foldedRanges(this.view.state).between(0, this.layout.doc.length, (from) => {
      folds.push(this.layout.toSource(from));
    });
    // CodeMirror compresses tall documents into a limited scrollbar range.
    // The same pixel offset can identify a different row after a cold restore.
    const { scrollTop, scrollLeft, scrollHeight, clientHeight } =
      this.view.scrollDOM;
    const bottom =
      clientHeight > 0 &&
      scrollTop > 0 &&
      scrollHeight - clientHeight - scrollTop < this.view.defaultLineHeight;
    // Do not force editor layout when hidden or already at either edge.
    const top =
      !clientHeight || scrollTop <= 0 || bottom
        ? 0
        : this.layout.toSource(
            this.view.lineBlockAtHeight(
              Math.max(0, scrollTop - this.view.documentPadding.top)
            ).from
          );
    return { anchor, head, folds, top, bottom, scrollLeft };
  }

  restoreViewState(state: Record<string, unknown>): void {
    const { anchor, head, folds, top, bottom, scrollLeft } = state;
    const valid = (offset: unknown): offset is number =>
      typeof offset === 'number' &&
      Number.isInteger(offset) &&
      offset >= 0 &&
      offset <= this.pretty.doc.length;
    if (!valid(anchor) || !valid(head)) return;
    this.view.dispatch({
      selection: {
        anchor: this.layout.toDisplay(anchor),
        head: this.layout.toDisplay(head),
      },
    });
    if (Array.isArray(folds)) {
      const effects = folds.flatMap((from) => {
        const range = valid(from) && this.displayFold(from);
        return range ? [foldEffect.of(range)] : [];
      });
      this.view.dispatch({ effects });
    }
    if (bottom === true) this.scrollToBottom();
    else if (valid(top) && top > 0)
      this.view.dispatch({
        effects: EditorView.scrollIntoView(this.layout.toDisplay(top), {
          y: 'start',
          yMargin: 0,
        }),
      });
    if (typeof scrollLeft === 'number')
      this.view.scrollDOM.scrollLeft = scrollLeft;
  }
}
