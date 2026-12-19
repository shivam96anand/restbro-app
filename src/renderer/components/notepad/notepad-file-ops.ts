/**
 * File operations exposed to the notepad UI.
 *
 * - Save flushes pending in-editor edits into the store before writing.
 * - Save respects the user's "trim trailing whitespace", "insert final
 *   newline" and "format on save" settings.
 * - All errors surface to the user as toasts (not console-only) and the tab's
 *   dirty flag is preserved on failure.
 */
import { NotepadSettings, NotepadTab } from '../../../shared/types';
import { NotepadStore } from './notepad-store';
import { ensureFinalNewline, trimTrailingWhitespace } from './notepad-editor';
import {
  defaultFileName,
  detectLanguageFromContent,
  detectLanguageFromPath,
  looksLikeOpenApi,
} from './notepad-language';
import { formatInBackground } from './notepad-format';
import type { NotepadFileInfo } from '../../../shared/notepad';
import { showNotepadToast } from './notepad-toast';
import { getFileName } from './notepad-utils';

export interface FileOperationsContext {
  store: NotepadStore;
  loadActiveTabIntoEditor: () => void;
  /** Container under which to show toasts. */
  getToastHost: () => HTMLElement;
  /** Flush any in-flight content debounce so the store has the latest text. */
  flushPendingContent: () => void;
  applySavedText: (id: string, text: string) => void;
}

/** Create a tab for a freshly read file, picking the best language for it. */
function openInNewTab(
  ctx: FileOperationsContext,
  filePath: string,
  content: string,
  meta: NotepadFileInfo
): void {
  const existing = ctx.store.getTabByFilePath(filePath);
  if (existing) {
    ctx.store.setActiveTab(existing.id);
    ctx.loadActiveTabIntoEditor();
    return;
  }
  // Unknown/absent extension (README, api-response.foo, …): sniff the body so
  // JSON/XML/YAML still get highlighted.
  let language =
    detectLanguageFromPath(filePath) ?? detectLanguageFromContent(content);
  // `.yaml`/`.json` are just the containers for an OpenAPI spec — upgrade so
  // the Swagger preview kicks in instead of raw YAML/JSON.
  if (
    (language === 'yaml' || language === 'json') &&
    looksLikeOpenApi(content)
  ) {
    language = 'swagger';
  }
  ctx.store.createTab({
    title: getFileName(filePath),
    content,
    encoding: meta.encoding,
    diskRevision: meta.diskRevision,
    filePath,
    language,
  });

  if (language === 'markdown' || language === 'swagger') {
    const newTab = ctx.store.getActiveTab();
    if (newTab) ctx.store.updateTab(newTab.id, { previewMode: true });
  }
}

export async function openFile(ctx: FileOperationsContext): Promise<void> {
  const result = await window.restbro.notepad.openFile();
  if (!result || result.canceled) return;

  if (result.error) {
    showNotepadToast(ctx.getToastHost(), result.error, 'error');
    return;
  }
  if (!result.filePath || result.content === undefined) return;

  openInNewTab(ctx, result.filePath, result.content, result);
}

/**
 * Open a file by absolute path (used by OS file-association).
 * Reuses an existing tab if one already points at the same path.
 */
export async function openFileByPath(
  ctx: FileOperationsContext,
  filePath: string
): Promise<void> {
  const existing = ctx.store.getTabByFilePath(filePath);
  if (existing) {
    ctx.store.setActiveTab(existing.id);
    ctx.loadActiveTabIntoEditor();
    return;
  }
  const result = await window.restbro.notepad.openPath(filePath);
  if (result?.error) {
    showNotepadToast(ctx.getToastHost(), result.error, 'error');
    return;
  }
  if (!result?.filePath || result.content === undefined) return;
  openInNewTab(ctx, result.filePath, result.content, result);
}

export async function saveActiveTab(
  ctx: FileOperationsContext,
  forceSaveAs = false
): Promise<boolean> {
  const activeTab = ctx.store.getActiveTab();
  if (!activeTab) return false;
  return saveTab(ctx, activeTab, forceSaveAs);
}

export async function saveTabById(
  ctx: FileOperationsContext,
  tabId: string,
  forceSaveAs = false
): Promise<boolean> {
  const tab = ctx.store.getState().tabs.find((t) => t.id === tabId);
  if (!tab) return false;
  return saveTab(ctx, tab, forceSaveAs);
}

const writes = new Map<string, Promise<boolean>>();

/** One dialog and one write per document. Await the same result for concurrent
 * Save and Close. A successful write may still leave newer edits unsaved. */
export function saveTab(
  ctx: FileOperationsContext,
  tab: NotepadTab,
  forceSaveAs = false
): Promise<boolean> {
  const current = writes.get(tab.id);
  if (current) return current;
  const task = writeSnapshot(ctx, tab.id, forceSaveAs)
    .catch(() => {
      showNotepadToast(
        ctx.getToastHost(),
        'Save failed. Your edits were kept.',
        'error'
      );
      return false;
    })
    .finally(() => writes.delete(tab.id));
  writes.set(tab.id, task);
  return task;
}

export function pendingSave(id: string): Promise<boolean> | undefined {
  return writes.get(id);
}

async function writeSnapshot(
  ctx: FileOperationsContext,
  id: string,
  forceSaveAs: boolean
): Promise<boolean> {
  ctx.flushPendingContent();
  const lookup = (): NotepadTab | undefined =>
    ctx.store.getState().tabs.find((t) => t.id === id);
  const tab = lookup();
  if (!tab) return false;
  if (!forceSaveAs && tab.filePath && !tab.isDirty) return true;
  const settings = ctx.store.getSettings();
  const formatted = settings.formatOnSave
    ? (await formatInBackground(tab.content, tab.language, settings.tabSize))
        .text
    : tab.content;
  const text = applyOnSaveTransforms(formatted, settings);
  const result = await window.restbro.notepad.saveFile({
    filePath: forceSaveAs ? undefined : tab.filePath,
    originalPath: tab.filePath,
    otherOpenPaths: ctx.store
      .getState()
      .tabs.flatMap((t) => (t.id !== id && t.filePath ? [t.filePath] : [])),
    diskRevision: tab.diskRevision,
    encoding: tab.encoding,
    originalContent:
      tab.filePath && !tab.diskRevision ? tab.savedContent : undefined,
    content: text,
    defaultName: tab.filePath
      ? getFileName(tab.filePath)
      : defaultFileName(tab.title, tab.language),
  });
  if (result?.canceled) return false;
  if (!result?.ok || !result.filePath) {
    showNotepadToast(
      ctx.getToastHost(),
      result?.error || 'Save failed. Your edits were kept.',
      'error'
    );
    return false;
  }
  ctx.flushPendingContent();
  const latest = lookup();
  if (!latest) return false;
  if (latest.content === tab.content && text !== latest.content) {
    ctx.applySavedText(id, text);
    ctx.store.updateContent(id, text);
  }
  let language =
    !latest.languageManuallySelected &&
    (tab.filePath !== result.filePath || !latest.language)
      ? (detectLanguageFromPath(result.filePath) ?? latest.language)
      : latest.language;
  if (
    !latest.languageManuallySelected &&
    (language === 'yaml' || language === 'json') &&
    looksLikeOpenApi(latest.content)
  )
    language = 'swagger';
  ctx.store.markSaved(id, result.filePath, text, {
    encoding: result.encoding ?? tab.encoding,
    diskRevision: result.diskRevision,
    language,
  });
  const clean = !lookup()?.isDirty;
  showNotepadToast(
    ctx.getToastHost(),
    clean
      ? `Saved ${getFileName(result.filePath)}`
      : 'Saved the previous version. Newer edits are unsaved.',
    clean ? 'success' : 'info',
    2300
  );
  return clean;
}

function applyOnSaveTransforms(
  content: string,
  settings: NotepadSettings
): string {
  let next = content;
  if (settings.trimTrailingWhitespace) next = trimTrailingWhitespace(next);
  if (settings.insertFinalNewline) next = ensureFinalNewline(next);
  return next;
}
