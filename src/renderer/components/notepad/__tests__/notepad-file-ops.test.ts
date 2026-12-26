/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// saveTab imports notepad-editor (which pulls in the browser-only monaco-editor
// package). The no-op / dirty paths under test never touch Monaco, so stub the
// editor helpers to keep monaco-editor out of the test module graph.
vi.mock('../notepad-editor', () => ({
  ensureFinalNewline: (s: string): string => s,
  trimTrailingWhitespace: (s: string): string => s,
}));

import { NotepadClose } from '../notepad-close';
import { DirtyModal } from '../notepad-modal';
import { formatText, formatInBackground } from '../notepad-format';
import { NotepadStore } from '../notepad-store';
import {
  openFileByPath,
  saveTab,
  FileOperationsContext,
} from '../notepad-file-ops';
import type { NotepadTab } from '../../../../shared/types';

describe('saveTab', () => {
  let store: NotepadStore;
  let saveFile: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    saveFile = vi.fn().mockResolvedValue({ ok: true, filePath: '/tmp/a.txt' });
    (window as any).restbro = {
      store: { get: vi.fn().mockResolvedValue({}), set: vi.fn() },
      notepad: { saveFile },
    };
    store = new NotepadStore();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (window as any).restbro;
  });

  function ctxFor(): FileOperationsContext {
    return {
      store,
      applySavedText: vi.fn(),
      loadActiveTabIntoEditor: vi.fn(),
      getToastHost: () => document.createElement('div'),
      flushPendingContent: vi.fn(),
    };
  }

  it('is a no-op (no disk write) for an unchanged, already-saved tab', async () => {
    const tab = store.createTab({ content: 'hello' });
    store.markSaved(tab.id, '/tmp/a.txt'); // clean + has filePath
    const saved = store.getActiveTab() as NotepadTab;

    const result = await saveTab(ctxFor(), saved, false);

    expect(result).toBe(true);
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('coalesces Save during an open dialog and keeps newer edits dirty', async () => {
    const tab = store.createTab({ content: 'version 1' });
    const ctx = ctxFor();
    const first = saveTab(ctx, tab);
    const second = saveTab(ctx, tab);
    store.updateContent(tab.id, 'version 2');
    expect(first).toBe(second);
    expect(await first).toBe(false);
    expect(store.getActiveTab()).toMatchObject({
      content: 'version 2',
      savedContent: 'version 1',
      isDirty: true,
    });
    expect(await saveTab(ctx, tab)).toBe(true);
    expect(saveFile).toHaveBeenCalledTimes(2);
    expect(saveFile).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: 'version 2', filePath: '/tmp/a.txt' })
    );
  });

  it('formats a snapshot without touching the live content on cancellation or error', async () => {
    store.updateSettings({ formatOnSave: true });
    const tab = store.createTab({
      language: 'json',
      content: '{"id":9007199254740993}',
    });
    const ctx = { ...ctxFor(), applySavedText: vi.fn() };
    saveFile
      .mockResolvedValueOnce({ canceled: true })
      .mockRejectedValueOnce(new Error('fail'));
    expect(await saveTab(ctx, tab)).toBe(false);
    expect(await saveTab(ctx, tab)).toBe(false);
    expect(ctx.applySavedText).not.toHaveBeenCalled();
    expect(store.getActiveTab()?.content).toBe(tab.content);
    expect(await saveTab(ctx, tab)).toBe(true);
    expect(ctx.applySavedText).toHaveBeenCalledWith(
      tab.id,
      '{\n  "id": 9007199254740993\n}'
    );
    expect(store.getActiveTab()?.isDirty).toBe(false);
  });

  it('aborts the entire close group even when a later prompt is canceled', async () => {
    store.createTab({ content: 'one' });
    store.createTab();
    store.createTab({ content: 'two' });
    const modal = new DirtyModal(document.createElement('div'));
    const prompt = vi
      .spyOn(modal, 'prompt')
      .mockResolvedValueOnce('discard')
      .mockResolvedValueOnce('cancel');
    const close = new NotepadClose(ctxFor(), modal);
    expect(await close.request('all')).toBe(false);
    expect(store.getState().tabs).toHaveLength(3);
    prompt.mockResolvedValue('discard');
    expect(await close.request('all')).toBe(true);
    expect(store.getState().tabs).toHaveLength(1);
    expect(store.getActiveTab()?.content).toBe('');
  });

  it('keeps drafts on quit without asking, even if an old session stored the prompt', async () => {
    const tabs = ['first', 'second'].map((content, i) => ({
      id: `t${i}`,
      title: `Untitled ${i}`,
      content,
      isDirty: true,
    }));
    await store.hydrate({
      notepad: { tabs, untitledCounter: 3, settings: { promptOnExit: true } },
    } as any);
    const ctx = ctxFor();
    vi.mocked(ctx.flushPendingContent).mockImplementationOnce(() =>
      store.updateContent('t1', 'last keystroke')
    );
    const modal = new DirtyModal(document.createElement('div'));
    const prompt = vi.spyOn(modal, 'prompt').mockResolvedValue('cancel');
    const close = new NotepadClose(ctx, modal);

    expect(await close.request('quit')).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
    expect(saveFile).not.toHaveBeenCalled();
    const saved = vi.mocked(window.restbro.store.set).mock.lastCall![0]
      .notepad!;
    expect(saved.tabs.map((t) => [t.content, t.isDirty])).toEqual([
      ['first', true],
      ['last keystroke', true],
    ]);
    expect(saved.settings).not.toHaveProperty('promptOnExit');

    store.updateSettings({ askBeforeQuit: true });
    expect(await close.request('quit')).toBe(false);
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('rechecks a freshly flushed tab and keeps it open when saving fails', async () => {
    const tab = store.createTab();
    const ctx = ctxFor();
    vi.mocked(ctx.flushPendingContent).mockImplementationOnce(() =>
      store.updateContent(tab.id, 'typed')
    );
    const modal = new DirtyModal(document.createElement('div'));
    vi.spyOn(modal, 'prompt').mockResolvedValue('save');
    saveFile.mockResolvedValueOnce({ ok: false, error: 'File changed' });
    expect(await new NotepadClose(ctx, modal).request('one', tab.id)).toBe(
      false
    );
    expect(store.getActiveTab()).toMatchObject({
      id: tab.id,
      isDirty: true,
      content: 'typed',
    });
  });

  it('still writes to disk when the tab is dirty', async () => {
    const tab = store.createTab({ content: 'hello' });
    store.markSaved(tab.id, '/tmp/a.txt');
    store.updateContent(tab.id, 'changed'); // now dirty
    const dirty = store.getActiveTab() as NotepadTab;

    await saveTab(ctxFor(), dirty, false);

    expect(saveFile).toHaveBeenCalledTimes(1);
  });

  it('always writes on Save As even when the tab is unchanged', async () => {
    const tab = store.createTab({ content: 'hello' });
    store.markSaved(tab.id, '/tmp/a.txt');
    const saved = store.getActiveTab() as NotepadTab;

    await saveTab(ctxFor(), saved, true); // forceSaveAs

    expect(saveFile).toHaveBeenCalledTimes(1);
  });
});

describe('openFileByPath language selection', () => {
  let store: NotepadStore;

  function ctx(): FileOperationsContext {
    return {
      store,
      applySavedText: vi.fn(),
      loadActiveTabIntoEditor: vi.fn(),
      getToastHost: () => document.createElement('div'),
      flushPendingContent: vi.fn(),
    };
  }

  function mockOpen(filePath: string, content: string): void {
    (window as any).restbro = {
      store: { get: vi.fn().mockResolvedValue({}), set: vi.fn() },
      notepad: {
        openPath: vi.fn().mockResolvedValue({ filePath, content }),
      },
    };
  }

  beforeEach(() => {
    store = new NotepadStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as any).restbro;
  });

  const spec = 'openapi: 3.0.0\ninfo:\n  title: x\n  version: "1"\npaths: {}\n';

  it('upgrades an OpenAPI .yaml file to the swagger preview', async () => {
    mockOpen('/tmp/openapi.yaml', spec);
    await openFileByPath(ctx(), '/tmp/openapi.yaml');
    const tab = store.getActiveTab();
    expect(tab?.language).toBe('swagger');
    expect(tab?.previewMode).toBe(true);
  });

  it('upgrades an OpenAPI .json file too', async () => {
    mockOpen('/tmp/swagger.json', JSON.stringify({ openapi: '3.0.0' }));
    await openFileByPath(ctx(), '/tmp/swagger.json');
    expect(store.getActiveTab()?.language).toBe('swagger');
  });

  it('leaves ordinary YAML and JSON files alone', async () => {
    mockOpen('/tmp/config.yaml', 'foo: bar\n');
    await openFileByPath(ctx(), '/tmp/config.yaml');
    expect(store.getActiveTab()?.language).toBe('yaml');
  });

  it('falls back to content sniffing for an unknown extension', async () => {
    mockOpen('/tmp/payload.bogus', '{"a": 1}');
    await openFileByPath(ctx(), '/tmp/payload.bogus');
    expect(store.getActiveTab()?.language).toBe('json');
  });
});

describe('safe Notepad formatting', () => {
  it('retains mixed XML and rejects malformed input', () => {
    const mixed = '<p> Hello <b>world</b> !</p>';
    expect(formatText(mixed, 'xml')).toMatchObject({ ok: true, text: mixed });
    const cdata = '<doc><![CDATA[ a < b ]]></doc>';
    expect(formatText(cdata, 'xml')).toMatchObject({ ok: true, text: cdata });
    const invalid = '<doc><A>bad</a></doc>';
    expect(formatText(invalid, 'xml')).toMatchObject({
      ok: false,
      text: invalid,
    });
  });

  it('keeps CRLF and indentation in large JSON', async () => {
    const value = 'a'.repeat(140000);
    const result = await formatInBackground(
      `{\r\n"text":"${value}"}`,
      'json',
      4
    );
    expect(result.text).toBe(`{\r\n    "text": "${value}"\r\n}`);
  });
});
