import type * as monaco from 'monaco-editor';
import { describe, expect, it, vi } from 'vitest';
import { observeBodyEdits } from '../monaco-body-edits';

type Change = Pick<
  monaco.editor.IModelContentChange,
  'rangeLength' | 'rangeOffset' | 'text'
>;
type Event = monaco.editor.IModelContentChangedEvent;

function mount(initial: string) {
  let value = initial.replace(/^\uFEFF/, '').replace(/\r?\n/g, '\r\n');
  let versionId = 1;
  let change!: (e: Event) => void;
  const model = {
    getValueLength: () => value.length,
    getVersionId: () => versionId,
  };
  const getValue = vi.fn(() => value);
  const callback = vi.fn();
  observeBodyEdits(
    {
      getModel: () => model,
      getValue,
      onDidChangeModelContent: (listener: typeof change) => {
        change = listener;
      },
    } as unknown as monaco.editor.IStandaloneCodeEditor,
    callback
  );

  function apply(changes: Change[], flags: Partial<Event> = {}) {
    for (const { rangeOffset, rangeLength, text } of changes) {
      value =
        value.slice(0, rangeOffset) +
        text +
        value.slice(rangeOffset + rangeLength);
    }
    change({ versionId: ++versionId, changes, ...flags } as Event);
    expect(callback).toHaveBeenLastCalledWith(value);
  }
  function autoPair() {
    value = '{}';
    versionId += 2;
    change({
      versionId: versionId - 1,
      changes: [{ rangeOffset: 0, rangeLength: 0, text: '{' }],
    } as Event);
    expect(callback).toHaveBeenLastCalledWith('{}');
    change({
      versionId,
      changes: [{ rangeOffset: 1, rangeLength: 0, text: '}' }],
    } as Event);
    expect(callback).toHaveBeenCalledTimes(1);
  }
  return { getValue, apply, autoPair };
}

describe('live body draft', () => {
  it('handles consecutive typing, cursor jumps, deletes, paste and a single-edit undo with a canonical read for replacement and undo', () => {
    const { apply, getValue } = mount('\uFEFF[\n"📁"\r\n]');
    apply([{ rangeOffset: 4, rangeLength: 0, text: 'p' }]);
    apply([{ rangeOffset: 5, rangeLength: 0, text: 'q' }]);
    apply([{ rangeOffset: 4, rangeLength: 2, text: '' }]);
    apply([{ rangeOffset: 3, rangeLength: 0, text: '"abc",\r\n' }]);
    apply([{ rangeOffset: 3, rangeLength: 8, text: '' }], { isUndoing: true });
    expect(getValue).toHaveBeenCalledTimes(4);
  });

  it('delivers the visible model once when auto-pairing has already applied the next event', () => {
    const { autoPair, apply, getValue } = mount('');
    autoPair();
    apply([{ rangeOffset: 1, rangeLength: 0, text: '1' }]);
    expect(getValue).toHaveBeenCalledTimes(2);
  });

  it('uses Monaco’s canonical result for multi-cursor, EOL conversion, flush and grouped edits', () => {
    const { apply, getValue } = mount('a\r\nb');
    apply([
      { rangeOffset: 3, rangeLength: 1, text: 'B' },
      { rangeOffset: 0, rangeLength: 1, text: 'A' },
    ]);
    apply([{ rangeOffset: 0, rangeLength: 4, text: 'A\nB' }], {
      isEolChange: true,
    });
    apply([{ rangeOffset: 0, rangeLength: 3, text: 'new' }], { isFlush: true });
    apply([{ rangeOffset: 0, rangeLength: 3, text: 'old' }], {
      versionId: 9,
      isRedoing: true,
    });
    expect(getValue).toHaveBeenCalledTimes(5);
  });
});
