import { RangeSetBuilder, StateEffect, Text } from '@codemirror/state';
import {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
} from '@codemirror/view';
import { TextLayout } from './raw-text-layout';
import { COLOR_BLOCK_SIZE, colorJsonSlice } from './raw-json-colors';

export const setQuoteIndex = StateEffect.define<Uint8Array>();
const keyColor = Decoration.mark({ class: 'raw-response-key' });
const punctuationColor = Decoration.mark({ class: 'raw-response-punctuation' });

export function rawResponseColors(
  language: 'json' | 'xml',
  layout: () => TextLayout,
  pretty?: Text
) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private index?: Uint8Array;
      constructor(view: EditorView) {
        this.decorations = this.color(view);
      }
      update(update: ViewUpdate): void {
        let refresh = update.viewportChanged || update.docChanged;
        for (const tr of update.transactions)
          for (const effect of tr.effects) {
            if (effect.is(setQuoteIndex)) {
              this.index = effect.value;
              refresh = true;
            }
          }
        if (refresh) this.decorations = this.color(update.view);
      }

      private color(view: EditorView): DecorationSet {
        const colors = new RangeSetBuilder<Decoration>();
        const model = layout();
        for (const range of view.visibleRanges) {
          const from = model.toSource(range.from),
            to = model.toSource(range.to);
          // In a hidden pane CodeMirror may briefly report the complete line as
          // visible before it measures; bound that transient range as well.
          const end = Math.min(to, from + 32 * 1024);
          const block = Math.floor(from / COLOR_BLOCK_SIZE);
          // In Pretty mode each line starts outside a JSON string.
          let start = block * COLOR_BLOCK_SIZE;
          if (pretty) {
            const line = pretty.lineAt(from);
            start = from - line.from > 8192 ? line.to + 1 : line.from;
            if (start >= end) continue;
          }
          const text = model.source.slice(start, end + 256);
          const mark = (left: number, right: number, key: boolean): void => {
            const a = Math.max(from, start + left),
              b = Math.min(end, start + right);
            if (a < b)
              colors.add(
                model.toDisplay(a),
                model.toDisplay(b, true),
                key ? keyColor : punctuationColor
              );
          };
          if (language === 'json') {
            if (pretty || block === 0 || this.index)
              colorJsonSlice(text, this.index?.[block] ?? 0, mark);
          } else {
            const tags = /<\/?[\w:.-]+|\/?>/g;
            for (let m = tags.exec(text); m; m = tags.exec(text))
              mark(m.index, tags.lastIndex, true);
          }
        }
        return colors.finish();
      }
    },
    { decorations: (plugin) => plugin.decorations }
  );
}
