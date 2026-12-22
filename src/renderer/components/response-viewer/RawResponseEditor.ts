import {
  Compartment,
  EditorState,
  StateEffect,
  StateField,
} from '@codemirror/state';
import { Decoration, EditorView, keymap } from '@codemirror/view';
import { defaultKeymap } from '@codemirror/commands';
import { rawResponseColors, setQuoteIndex } from './raw-response-colors';
import { rawTextLayout, TextLayout } from './raw-text-layout';
import type { PrettyJsonLayout } from './pretty-json-layout';
import { ResponseSearch } from './ResponseSearch';
import { ResponseTextClient } from './response-text-client';

const theme = EditorView.theme(
  {
    '&': {
      height: '100%',
      color: 'var(--text-primary)',
      background: 'var(--bg-primary)',
    },
    '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-mono)' },
    '.cm-content': { padding: '12px 0', caretColor: 'var(--primary-color)' },
    '&.cm-focused': { outline: 'none' },
  },
  { dark: true }
);

const activeMatch = StateEffect.define<{ from: number; to: number } | null>();
const matchHighlight = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(activeMatch)) {
        const range = effect.value;
        return range
          ? Decoration.set([
              Decoration.mark({ class: 'raw-response-match' }).range(
                range.from,
                range.to
              ),
            ])
          : Decoration.none;
      }
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export class RawResponseEditor {
  protected readonly view: EditorView;
  protected layout: TextLayout;
  private readonly layoutForWrap: (wrap: boolean) => TextLayout;
  private currentMatch: { from: number; to: number } | null = null;
  private panel: ResponseSearch;
  private wrapping = new Compartment();
  private timer?: ReturnType<typeof setTimeout>;
  private searchRevision = 0;
  private total = 0;
  private index = -1;
  private disposed = false;
  private events = new AbortController();

  selectedText(): string {
    const range = this.view.state.selection.main;
    return range.empty ? '' : this.layout.copyRange(range.from, range.to);
  }
  constructor(
    container: HTMLElement,
    text: string | PrettyJsonLayout,
    private readonly document: ResponseTextClient,
    wrap: boolean,
    fontSize: number,
    language: 'json' | 'xml' | 'plain'
  ) {
    container.classList.add('raw-response-editor');
    const raw = typeof text === 'string';
    this.layoutForWrap = raw
      ? (on): TextLayout => rawTextLayout(text, on)
      : (on): TextLayout => text.display(on);
    this.layout = this.layoutForWrap(wrap);
    this.view = new EditorView({
      parent: container,
      doc: this.layout.doc,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.clipboardOutputFilter.of((value, state) => {
          const range = state.selection.main;
          return range.empty
            ? value
            : this.layout.copyRange(range.from, range.to);
        }),
        EditorView.contentAttributes.of({
          'aria-label': raw ? 'Raw response' : 'Pretty JSON response',
        }),
        keymap.of(defaultKeymap),
        this.wrapping.of(wrap ? EditorView.lineWrapping : []),
        language === 'plain'
          ? []
          : rawResponseColors(
              language,
              () => this.layout,
              raw ? undefined : text.doc
            ),
        matchHighlight,
        theme,
      ],
    });
    if (raw && language === 'json') {
      void this.document.run({ type: 'quoteIndex' }).then((index) => {
        if (!this.disposed && index)
          this.view.dispatch({ effects: setQuoteIndex.of(index) });
      });
    }
    this.setFontSize(fontSize);
    this.panel = new ResponseSearch(container, !raw);
    this.panel.onSearchChange((query) => this.search(query));
    this.panel.onNavigate((direction) => this.navigate(direction));
    container.addEventListener(
      'keydown',
      (e) => {
        if (
          (e.metaKey || e.ctrlKey) &&
          !e.shiftKey &&
          !e.altKey &&
          e.key.toLowerCase() === 'f'
        ) {
          e.preventDefault();
          e.stopPropagation();
          this.toggleFind();
        }
      },
      { capture: true, signal: this.events.signal }
    );
  }

  /** Reparenting the response panel resets Chromium's scroll container. */
  preserveScroll(): () => void {
    const { scrollTop, scrollLeft } = this.view.scrollDOM;
    return () => {
      if (this.disposed) return;
      this.view.scrollDOM.scrollTop = scrollTop;
      this.view.scrollDOM.scrollLeft = scrollLeft;
    };
  }

  triggerFind(): void {
    this.panel.show();
  }
  toggleFind(): void {
    this.panel.toggle();
  }
  clearSearch(): void {
    this.panel.hide();
  }

  search(query: string): void {
    clearTimeout(this.timer);
    const revision = ++this.searchRevision;
    this.total = 0;
    this.index = -1;
    this.panel.updateResults(0, 0);
    this.panel.setQuery(query);
    this.currentMatch = null;
    this.view.dispatch({ effects: activeMatch.of(null) });
    if (!query) return;
    this.timer = setTimeout(async () => {
      const result = await this.document.run({
        type: 'search',
        query,
        options: this.panel.options && { ...this.panel.options },
      });
      if (!result || revision !== this.searchRevision) return;
      this.total = result.total;
      this.index = result.index;
      this.showMatch(result.offset, result.length ?? query.length);
    }, 100);
  }

  async navigate(direction: number): Promise<void> {
    if (!this.total) return;
    const revision = this.searchRevision;
    this.index = (this.index + direction + this.total) % this.total;
    const result = await this.document.run({
      type: 'match',
      offset: this.index,
    });
    if (
      !result ||
      revision !== this.searchRevision ||
      result.index !== this.index
    )
      return;
    this.showMatch(
      result.offset,
      result.length ?? this.panel.getQuery().length
    );
  }

  private showMatch(offset: number, length: number): void {
    this.panel.updateResults(this.index + 1, this.total, this.index);
    if (offset < 0) return;
    this.currentMatch = { from: offset, to: offset + length };
    const from = this.layout.toDisplay(offset);
    const to = this.layout.toDisplay(offset + length, true);
    this.view.dispatch({
      selection: { anchor: from, head: to },
      effects: [
        activeMatch.of({ from, to }),
        EditorView.scrollIntoView(from, { y: 'center' }),
      ],
    });
  }

  setWordWrap(on: boolean): void {
    const active = this.wrapping.get(this.view.state);
    if ((active === EditorView.lineWrapping) === on) return;
    const wrap = this.wrapping.reconfigure(on ? EditorView.lineWrapping : []);
    if (!this.layout.hasLongLines) {
      this.view.dispatch({ effects: wrap });
      return;
    }
    const old = this.layout;
    this.layout = this.layoutForWrap(on);
    const selection = this.view.state.selection.main;
    const anchor = this.layout.toDisplay(old.toSource(selection.anchor));
    const head = this.layout.toDisplay(old.toSource(selection.head));
    const top = this.layout.toDisplay(old.toSource(this.view.viewport.from));
    const match = this.currentMatch;
    this.view.dispatch({
      changes: { from: 0, to: old.doc.length, insert: this.layout.doc },
      selection: { anchor, head },
      effects: [
        wrap,
        activeMatch.of(
          match
            ? {
                from: this.layout.toDisplay(match.from),
                to: this.layout.toDisplay(match.to, true),
              }
            : null
        ),
        EditorView.scrollIntoView(top),
      ],
    });
  }

  setFontSize(px: number): void {
    this.view.dom.style.fontSize = px + 'px';
  }

  scrollToTop(): void {
    this.view.dispatch({
      effects: EditorView.scrollIntoView(0, { x: 'start', y: 'start' }),
    });
  }
  scrollToBottom(): void {
    this.view.dispatch({
      effects: EditorView.scrollIntoView(this.view.state.doc.length, {
        y: 'end',
      }),
    });
  }

  getSearchInfo(): { total: number; current: number } {
    return { total: this.total, current: this.index + 1 };
  }

  dispose(): void {
    this.disposed = true;
    this.events.abort();
    clearTimeout(this.timer);
    this.searchRevision++;
    this.panel.destroy();
    this.view.destroy();
  }
}
