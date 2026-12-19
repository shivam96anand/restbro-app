import { describe, expect, it, vi } from 'vitest';
import * as monaco from 'monaco-editor';
import {
  createBodyMonacoEditor,
  forceInitialViewportTokenization,
} from '../monaco-tokenization';

vi.mock('monaco-editor', () => ({ editor: { create: vi.fn() } }));

function editorFor(startLineNumber: number, endLineNumber: number) {
  const forceTokenization = vi.fn();
  const editor = {
    getModel: () => ({ tokenization: { forceTokenization } }),
    getVisibleRanges: () => [{ startLineNumber, endLineNumber }],
    handleInitialized: vi.fn(),
    render: vi.fn(),
  };
  return { editor, forceTokenization };
}

describe('initial body highlighting', () => {
  it('keeps folding without requesting a second full-document outline for a large response', () => {
    const layout = vi.fn();
    const disconnect = vi.fn();
    const observe = vi.fn();
    let onResize!: ResizeObserverCallback;
    let dispose!: () => void;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          onResize = callback;
        }
        observe = observe;
        disconnect = disconnect;
      }
    );
    const host = { isConnected: true };
    const resize = (width: number, height: number): void =>
      onResize(
        [{ contentRect: { width, height } } as ResizeObserverEntry],
        {} as ResizeObserver
      );
    vi.mocked(monaco.editor.create).mockReturnValue({
      layout,
      onDidDispose: (callback: () => void) => {
        dispose = callback;
      },
      updateOptions: vi.fn(),
      getContribution: vi.fn(),
    } as never);
    try {
      createBodyMonacoEditor(host as HTMLElement, {
        language: 'json',
        value: '[\n' + '  1,\n'.repeat(300_000) + '  2\n]',
        readOnly: true,
        folding: true,
        automaticLayout: true,
        wordWrap: 'on',
      });
      expect(monaco.editor.create).toHaveBeenLastCalledWith(
        host,
        expect.objectContaining({
          stickyScroll: { enabled: false },
          folding: true,
          wordWrap: 'on',
          automaticLayout: false,
        })
      );
      expect(observe).toHaveBeenCalledWith(host);
      resize(0, 0);
      host.isConnected = false;
      resize(600, 400);
      expect(layout).not.toHaveBeenCalled();
      host.isConnected = true;
      resize(800, 450);
      expect(layout).toHaveBeenCalledWith({ width: 800, height: 450 });
      dispose();
      expect(disconnect).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(['json', 'xml'])(
    'shows Unicode verbatim and silences edit attempts in a read-only %s response',
    (language) => {
      const dispose = vi.fn();
      const getContribution = vi.fn().mockReturnValue({ dispose });
      vi.mocked(monaco.editor.create).mockReturnValue({
        getContribution,
      } as never);
      const value = '4 – Niedrig';
      createBodyMonacoEditor({} as HTMLElement, {
        value,
        language,
        readOnly: true,
      });
      expect(monaco.editor.create).toHaveBeenLastCalledWith(
        {},
        {
          value,
          language,
          readOnly: true,
          unicodeHighlight: {
            ambiguousCharacters: false,
            invisibleCharacters: false,
            nonBasicASCII: false,
          },
        }
      );
      expect(getContribution).toHaveBeenCalledWith(
        'editor.contrib.readOnlyMessageController'
      );
      expect(dispose).toHaveBeenCalledOnce();
    }
  );

  it('keeps grammars for tall pretty bodies and restores default settings for future editors', () => {
    const editor = { updateOptions: vi.fn() };
    vi.mocked(monaco.editor.create).mockReturnValue(editor as never);
    const value = '\n'.repeat(300_000);
    createBodyMonacoEditor({} as HTMLElement, { value });
    expect(monaco.editor.create).toHaveBeenLastCalledWith(
      {},
      { value, largeFileOptimizations: false }
    );
    expect(editor.updateOptions).toHaveBeenCalledWith({
      largeFileOptimizations: true,
    });
  });

  it('colors the first visible lines before rendering', () => {
    const { editor, forceTokenization } = editorFor(1, 24);
    forceInitialViewportTokenization(editor as never);
    expect(forceTokenization.mock.calls).toEqual([[24]]);
    expect(forceTokenization.mock.invocationCallOrder[0]).toBeLessThan(
      editor.render.mock.invocationCallOrder[0]
    );
  });

  it('explicitly colors a one-line model after the theme invalidates its tokens', () => {
    const { editor, forceTokenization } = editorFor(1, 1);
    forceInitialViewportTokenization(editor as never);
    expect(forceTokenization).toHaveBeenCalledWith(1);
  });

  it('refreshes a restored viewport without tokenizing preceding pages', () => {
    const { editor, forceTokenization } = editorFor(61000, 61024);
    forceInitialViewportTokenization(editor as never);
    expect(editor.handleInitialized).toHaveBeenCalledOnce();
    expect(forceTokenization).not.toHaveBeenCalled();
    expect(editor.render).toHaveBeenCalledWith(true);
  });
});
