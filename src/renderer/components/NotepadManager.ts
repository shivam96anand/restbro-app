/**
 * Coordinates the Notepad tab: global chrome (top-bar actions, status bar,
 * context menu, dirty modal, settings) plus one or two `PaneController`s for
 * the (optional) side-by-side split view. Per-editor concerns live in
 * `PaneController`; this class owns the store, cross-pane operations, focus
 * tracking and file/OS integration.
 */
import { NotepadState, NotepadTab } from '../../shared/types';
import { NotepadClose } from './notepad/notepad-close';
import { NotepadModels } from './notepad/notepad-models';
import { isNotepadActive } from './notepad/notepad-utils';
import { NotepadStore } from './notepad/notepad-store';
import { buildNotepadLayout, NotepadElements } from './notepad/notepad-layout';
import { PaneController, PaneHost } from './notepad/notepad-pane';
import {
  openFile,
  openFileByPath,
  saveActiveTab,
  saveTabById,
  FileOperationsContext,
} from './notepad/notepad-file-ops';
import { updateStatusBar } from './notepad/notepad-tabs-ui';
import {
  createKeyboardHandler,
  handleContextMenuAction,
  KeyboardHandler,
} from './notepad/notepad-keyboard';
import { DirtyModal } from './notepad/notepad-modal';
import { SettingsMenu } from './notepad/notepad-settings';
import { showNotepadToast } from './notepad/notepad-toast';
import {
  canFormatLanguage,
  formatInBackground,
} from './notepad/notepad-format';
import { extensionForLanguage } from './notepad/notepad-language';

// Re-export for callers that imported this helper from the old module.
export { detectLanguageFromPath } from './notepad/notepad-language';

export class NotepadManager {
  private readonly container: HTMLElement;
  private elements!: NotepadElements;
  private readonly store = new NotepadStore();
  private panes: PaneController[] = [];
  private modal!: DirtyModal;
  private settingsMenu!: SettingsMenu;
  private keyHandler: KeyboardHandler | null = null;
  private readonly models = new NotepadModels();
  private close!: NotepadClose;
  private initialization?: Promise<void>;
  private pendingRatio: number | null = null;

  constructor(container?: HTMLElement | null) {
    this.container = container || document.createElement('div');
    // Quit can arrive before the lazy workspace has ever been opened.
    window.restbro.notepad.onBeforeQuit(async (id) => {
      let allowed = !this.initialization;
      try {
        if (this.initialization) {
          window.restbro.notepad.quitPending(id);
          await this.initialization;
          this.panes.forEach((p) =>
            p.saveViewState(this.store.getPaneActiveTabId(p.paneId))
          );
          allowed = await this.close.request('quit');
        }
      } catch {
        allowed = false;
        showNotepadToast(
          this.container,
          'Unable to save the Notepad session. Quit canceled.',
          'error'
        );
      } finally {
        window.restbro.notepad.sendQuitDecision(id, allowed);
      }
    });
  }

  /** Lazy initialization — safe to call multiple times; only runs once. */
  ensureInitialized(): Promise<void> {
    return (this.initialization ??= this._doInitialize());
  }

  /** @deprecated Use ensureInitialized() instead. */
  async initialize(): Promise<void> {
    await this.ensureInitialized();
  }

  private async _doInitialize(): Promise<void> {
    if (!this.container) return;
    this.buildLayout();

    // Hydrate BEFORE attaching keyboard listeners so a Cmd+S between init and
    // hydrate can't save an empty buffer over a real file.
    await this.store.hydrate();
    if (!this.store.getState().tabs.length) this.store.createTab();
    if (!this.store.getActiveTab() && this.store.getState().tabs.length) {
      this.store.setActiveTab(this.store.getState().tabs[0].id);
    }

    this.applySettingsToEditors();
    this.renderState(this.store.getState());
    this.attachListeners();
    this.store.subscribe((updated) => this.renderState(updated));
    this.focusedPane().focus();
  }

  private buildLayout(): void {
    this.elements = buildNotepadLayout(this.container, {
      onZoomOut: () => this.adjustZoom(-1),
      onZoomIn: () => this.adjustZoom(1),
      onOpenFile: () => void openFile(this.getFileOpsContext()),
      onSave: () => void saveActiveTab(this.getFileOpsContext()),
      onTogglePreview: () => this.togglePreview(),
      onToggleSplit: () => this.toggleSplit(),
      onFormat: () => void this.formatActiveTab(),
      onSettingsClick: (anchor) =>
        this.settingsMenu.toggle(anchor, this.store.getSettings()),
      onLanguageChange: (lang) => this.setActiveTabLanguage(lang),
      onFind: () => this.focusedPane().find(),
      onReplace: () => this.focusedPane().replace(),
    });

    const host = this.getPaneHost();
    this.panes = [
      new PaneController(0, this.elements.pane0Root, host),
      new PaneController(1, this.elements.pane1Root, host),
    ];
    this.panes.forEach((p) => p.init());

    this.modal = new DirtyModal(this.elements.dirtyModal, {
      titleEl: this.elements.dirtyModalTitle,
      bodyEl: this.elements.dirtyModalBody,
    });
    this.close = new NotepadClose(this.getFileOpsContext(), this.modal);
    this.settingsMenu = new SettingsMenu(this.elements.settingsHost, {
      onChange: (updates): void => {
        this.store.updateSettings(updates);
        this.applySettingsToEditors();
      },
    });

    this.attachDivider();
  }

  private getPaneHost(): PaneHost {
    return {
      store: this.store,
      getSettings: () => this.store.getSettings(),
      models: this.models,
      onFocusPane: (paneId) => this.focusPane(paneId),
      onActivateTab: (paneId, tabId) => this.activateTab(paneId, tabId),
      onCloseTab: (tabId) => void this.close.request('one', tabId),
      onRenameTab: (tabId) => this.renameTab(tabId),
      onNewTab: (paneId) => this.createNewTab(paneId),
      onContextMenu: (tabId, x, y, hasFile) =>
        this.showContextMenu(tabId, x, y, hasFile),
      onReorderInPane: (paneId, from, to) =>
        this.store.moveTabWithinPane(paneId, from, to),
      onEditorActivity: (paneId): void => {
        if (this.store.getFocusedPaneId() === paneId) {
          this.doUpdateStatusBar(this.store.getActiveTab());
        }
      },
    };
  }

  private focusedPane(): PaneController {
    return this.panes[this.store.getFocusedPaneId()] ?? this.panes[0];
  }

  private focusPane(paneId: number): void {
    if (this.store.getFocusedPaneId() === paneId) return;
    if (!this.store.getTabsForPane(paneId).length) return;
    this.store.setFocusedPane(paneId);
  }

  private renderState(state: NotepadState): void {
    this.applySplitLayout();
    const focused = this.store.getFocusedPaneId();
    this.panes.forEach((p) => p.setFocused(p.paneId === focused));
    this.panes.forEach((p) => p.sync(state));
    this.models.retain(state.tabs);
    this.updateGlobalChrome();
  }

  /** Show/hide the second pane + divider and apply the split ratio. */
  private applySplitLayout(): void {
    const split = this.store.isSplitEnabled();
    this.elements.pane1Root.classList.toggle('hidden', !split);
    this.elements.paneDivider.classList.toggle('hidden', !split);
    this.elements.panesHost.classList.toggle('split', split);
    if (split) {
      const ratio = this.store.getSplitRatio();
      this.elements.pane0Root.style.flex = `0 0 ${ratio * 100}%`;
      this.elements.pane1Root.style.flex = '1 1 0';
    } else {
      this.elements.pane0Root.style.flex = '';
      this.elements.pane1Root.style.flex = '';
    }
  }

  /** Update global chrome (status bar, toolbar button states) for the focused pane. */
  private updateGlobalChrome(): void {
    const active = this.store.getActiveTab();
    const isJson = active?.language === 'json';
    this.elements.formatBtn.classList.toggle(
      'hidden',
      !canFormatLanguage(active?.language)
    );
    this.elements.previewToggleBtn.disabled = isJson;
    this.elements.previewToggleBtn.classList.toggle(
      'active',
      Boolean(active?.previewMode)
    );
    this.elements.languagePicker.value = active?.language ?? 'plaintext';

    const split = this.store.isSplitEnabled();
    this.elements.splitBtn.classList.toggle('active', split);
    this.elements.splitBtn.setAttribute('aria-pressed', String(split));
    this.elements.splitBtn.textContent = split ? 'Unsplit' : 'Split';

    this.doUpdateStatusBar(active);
  }

  private getFileOpsContext(): FileOperationsContext {
    return {
      store: this.store,
      applySavedText: (id, text) => this.models.replace(id, text),
      loadActiveTabIntoEditor: () => this.focusedPane().focus(),
      getToastHost: () => this.elements.root,
      // Flush every pane so a Save/switch/quit never writes a stale buffer,
      // regardless of which pane the target tab lives in.
      flushPendingContent: () => this.panes.forEach((p) => p.flushPending()),
    };
  }

  private activateTab(paneId: number, tabId: string): void {
    this.store.setActiveTab(tabId, paneId);
    this.panes[paneId]?.focus();
  }

  private createNewTab(paneId?: number): void {
    const p = paneId ?? this.store.getFocusedPaneId();
    this.store.createTab(undefined, p);
    this.panes[p]?.focus();
  }

  /** Toggle the split view (Split ↔ Unsplit toolbar button). */
  private toggleSplit(): void {
    this.panes.forEach((pane) => {
      pane.flushPending();
      pane.saveViewState(this.store.getPaneActiveTabId(pane.paneId));
    });
    if (this.store.isSplitEnabled()) this.store.disableSplit();
    else this.store.enableSplit();
    requestAnimationFrame(() => {
      this.panes.forEach((p) => p.layout());
      this.focusedPane().focus();
    });
  }

  /** Move a tab to the other pane (context-menu "Move to Other View"). */
  private moveTabToOtherView(tabId: string): void {
    const tab = this.store.getState().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const target = (tab.paneId ?? 0) === 0 ? 1 : 0;
    this.panes.forEach((p) => p.flushPending());
    this.store.moveTabToPane(tabId, target);
    requestAnimationFrame(() => {
      this.panes.forEach((p) => p.layout());
      this.focusedPane().focus();
    });
  }

  /**
   * Open a new Notepad tab with pretty-printed content. Entry point for the
   * response viewer's "Open in Notepad" action. Content that fails to parse
   * opens as-is with a non-blocking notice so the payload is never lost.
   */
  async openInNotepad(
    text: string,
    options: { title?: string; language?: string } = {}
  ): Promise<void> {
    await this.ensureInitialized();
    const language = options.language ?? 'json';
    const title = options.title ?? `response.${extensionForLanguage(language)}`;
    const formatted = await formatInBackground(
      text,
      language,
      this.store.getSettings().tabSize
    );
    this.store.createTab({ title, content: formatted.text, language });
    this.focusedPane().focus();
    if (!formatted.ok) {
      showNotepadToast(
        this.elements.root,
        `Opened as-is — the content is not valid ${language.toUpperCase()}.`,
        'info'
      );
    }
  }

  /**
   * Open a file by absolute path (used by the app-level OS file-open bridge).
   * De-dupes: `openFileByPath` re-activates an existing tab for the same path.
   */
  async openPath(filePath: string): Promise<void> {
    await this.ensureInitialized();
    await openFileByPath(this.getFileOpsContext(), filePath);
    this.focusedPane().focus();
  }

  /** Open the OS file picker in the Notepad (application menu "Open File…"). */
  async openFileDialog(): Promise<void> {
    await this.ensureInitialized();
    if (this.modal.isOpen) return;
    await openFile(this.getFileOpsContext());
  }

  /** Save the active Notepad tab (application menu Save / Save As). */
  async saveActive(saveAs = false): Promise<void> {
    await this.ensureInitialized();
    if (this.modal.isOpen) return;
    if (saveAs) {
      const active = this.store.getActiveTab();
      if (active) await saveTabById(this.getFileOpsContext(), active.id, true);
      return;
    }
    await saveActiveTab(this.getFileOpsContext());
  }

  /** Close the active Notepad tab (application menu Close Tab). */
  async closeActive(): Promise<void> {
    await this.ensureInitialized();
    const active = this.store.getActiveTab();
    if (active) await this.close.request('one', active.id);
  }

  private async handleDropFiles(
    paneId: number,
    paths: string[]
  ): Promise<void> {
    this.focusPane(paneId);
    for (const p of paths) {
      await openFileByPath(this.getFileOpsContext(), p);
    }
  }

  private adjustZoom(delta: number): void {
    const settings = this.store.getSettings();
    const next = Math.min(24, Math.max(10, settings.fontSize + delta));
    if (next === settings.fontSize) return;
    this.store.updateSettings({ fontSize: next });
    this.applySettingsToEditors();
  }

  private applySettingsToEditors(): void {
    const s = this.store.getSettings();
    this.panes.forEach((p) => p.applySettings(s));
  }

  private async formatActiveTab(): Promise<void> {
    const result = await this.focusedPane().formatDocument();
    if (result.ok) return;
    const language = this.store.getActiveTab()?.language;
    const label = language ? language.toUpperCase() : 'content';
    showNotepadToast(
      this.elements.root,
      `Invalid ${label} — nothing changed.`,
      'error'
    );
  }

  private switchTab(direction: 1 | -1): void {
    const p = this.store.getFocusedPaneId();
    const tabs = this.store.getTabsForPane(p);
    if (tabs.length < 2) return;
    const activeId = this.store.getPaneActiveTabId(p);
    let idx = tabs.findIndex((t) => t.id === activeId);
    if (idx === -1) idx = 0;
    const next = (idx + direction + tabs.length) % tabs.length;
    this.activateTab(p, tabs[next].id);
  }

  private setActiveTabLanguage(language: string): void {
    const active = this.store.getActiveTab();
    if (!active) return;
    this.store.updateTab(active.id, {
      language,
      languageManuallySelected: true,
    });
    this.focusedPane().setLanguage(language);
  }

  private togglePreview(): void {
    const active = this.store.getActiveTab();
    if (!active) return;
    this.store.updateTab(active.id, { previewMode: !active.previewMode });
    requestAnimationFrame(() => this.focusedPane().layout());
  }

  private doUpdateStatusBar(tab?: NotepadTab): void {
    const pane = this.focusedPane();
    const model = pane.getEditor()?.getModel() ?? null;
    const metrics =
      tab && model
        ? {
            lines: model.getLineCount(),
            chars: model.getValueLength(),
            eol: (model.getEOL() === '\r\n' ? 'CRLF' : 'LF') as 'LF' | 'CRLF',
          }
        : undefined;
    updateStatusBar(
      {
        statusFile: this.elements.statusFile,
        statusState: this.elements.statusState,
        statusCursor: this.elements.statusCursor,
        statusLines: this.elements.statusLines,
        statusChars: this.elements.statusChars,
        statusLanguage: this.elements.statusLanguage,
        statusSelection: this.elements.statusSelection,
        statusEol: this.elements.statusEol,
        statusIndent: this.elements.statusIndent,
      },
      pane.getCursor(),
      { tabSize: this.store.getSettings().tabSize },
      tab,
      undefined,
      metrics
    );
  }

  private async renameTab(tabId: string): Promise<void> {
    const tab = this.store.getState().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const next = await this.modal.rename(tab.title);
    if (next) this.store.updateTab(tabId, { title: next });
  }

  private revealTab(tabId: string): void {
    const tab = this.store.getState().tabs.find((t) => t.id === tabId);
    if (tab?.filePath) window.restbro.notepad.revealInFolder(tab.filePath);
  }

  private async copyTabPath(tabId: string): Promise<void> {
    const tab = this.store.getState().tabs.find((t) => t.id === tabId);
    if (!tab?.filePath) return;
    await window.restbro.notepad.copyPath(tab.filePath);
    showNotepadToast(
      this.elements.root,
      'Path copied to clipboard',
      'success',
      1800
    );
  }

  private attachListeners(): void {
    const isMac = navigator.platform.toLowerCase().includes('mac');
    this.keyHandler = createKeyboardHandler(isMac, {
      onSave: (saveAs) => void saveActiveTab(this.getFileOpsContext(), saveAs),
      onOpenFile: () => void openFile(this.getFileOpsContext()),
      onNewTab: () => this.createNewTab(),
      onCloseActiveTab: () => {
        const active = this.store.getActiveTab();
        if (active) void this.close.request('one', active.id);
      },
      onNextTab: () => this.switchTab(1),
      onPrevTab: () => this.switchTab(-1),
      onFind: () => this.focusedPane().find(),
      onReplace: () => this.focusedPane().replace(),
      onGoToLine: () => this.focusedPane().goToLine(),
      onZoomIn: () => this.adjustZoom(1),
      onZoomOut: () => this.adjustZoom(-1),
    });
    document.addEventListener('keydown', this.keyHandler);

    // Monaco consumes Escape inside its editor. Give an open menu priority.
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape' || !isNotepadActive() || this.modal.isOpen)
          return;
        if (!this.elements.contextMenu.classList.contains('hidden')) {
          e.preventDefault();
          e.stopPropagation();
          this.hideContextMenu();
          this.focusedPane().focus();
        } else if (this.settingsMenu.isOpen) {
          e.preventDefault();
          e.stopPropagation();
          this.settingsMenu.close();
          this.focusedPane().focus();
        }
      },
      true
    );

    // ESC closes the preview pane of the focused tab.
    document.addEventListener('keydown', (e) => {
      if (
        e.key === 'Escape' &&
        isNotepadActive() &&
        !this.modal.isOpen &&
        !e.defaultPrevented
      ) {
        const active = this.store.getActiveTab();
        if (active?.previewMode) {
          e.preventDefault();
          this.store.updateTab(active.id, { previewMode: false });
        }
      }
    });

    window.addEventListener('beforeunload', () => {
      this.panes.forEach((p) => p.flushPending());
      void this.store.flushPersist();
    });

    document.addEventListener('click', (e) => {
      if (!(e.target as HTMLElement).closest('#notepad-context-menu')) {
        this.hideContextMenu();
      }
    });

    this.elements.contextMenu.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const action = target.dataset.action;
      const tabId = this.elements.contextMenu.dataset.tabId;
      if (!action) return;
      e.preventDefault();
      this.hideContextMenu();
      handleContextMenuAction(action, tabId, {
        onNew: () => this.createNewTab(),
        onRename: (id) => this.renameTab(id),
        onSave: (id) => void saveTabById(this.getFileOpsContext(), id),
        onSaveAs: (id) => void saveTabById(this.getFileOpsContext(), id, true),
        onMoveToOtherView: (id) => this.moveTabToOtherView(id),
        onClose: (id) => void this.close.request('one', id),
        onCloseOthers: (id) => void this.close.request('others', id),
        onCloseLeft: (id) => void this.close.request('left', id),
        onCloseRight: (id) => void this.close.request('right', id),
        onCloseAll: () => void this.close.request('all'),
        onReveal: (id) => this.revealTab(id),
        onCopyPath: (id) => void this.copyTabPath(id),
      });
    });

    window.restbro.notepad.onFileDrop((paneId, paths) => {
      this.panes.forEach((p) => p.hideDropOverlay());
      if (!this.modal.isOpen) void this.handleDropFiles(paneId, paths);
    });
  }

  /** Make the split divider draggable; persists the ratio on release. */
  private attachDivider(): void {
    const divider = this.elements.paneDivider;
    const host = this.elements.panesHost;
    let dragging = false;

    const onMove = (e: MouseEvent): void => {
      if (!dragging) return;
      const rect = host.getBoundingClientRect();
      const ratio = Math.max(
        0.2,
        Math.min(0.8, (e.clientX - rect.left) / rect.width)
      );
      this.pendingRatio = ratio;
      this.elements.pane0Root.style.flex = `0 0 ${ratio * 100}%`;
      this.elements.pane1Root.style.flex = '1 1 0';
      this.panes.forEach((p) => p.layout());
    };
    const onUp = (): void => {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('notepad-resizing');
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      if (this.pendingRatio !== null) {
        this.store.setSplitRatio(this.pendingRatio);
        this.pendingRatio = null;
      }
    };

    divider.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragging = true;
      document.body.classList.add('notepad-resizing');
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  private showContextMenu(
    tabId: string,
    x: number,
    y: number,
    hasFile: boolean
  ): void {
    if (!this.store.getState().tabs.some((t) => t.id === tabId)) return;
    this.settingsMenu.close();
    this.elements.contextMenu.style.left = '0';
    this.elements.contextMenu.style.top = '0';
    this.elements.contextMenu.dataset.tabId = tabId;
    this.elements.contextMenu.classList.remove('hidden');
    const toggle = (action: string, show: boolean): void => {
      const btn = this.elements.contextMenu.querySelector(
        `[data-action="${action}"]`
      ) as HTMLElement | null;
      if (btn) btn.style.display = show ? 'block' : 'none';
    };
    toggle('reveal', hasFile);
    toggle('copyPath', hasFile);
    // Only offer "Close to the Left/Right" when there are tabs on that side
    // within the tab's own pane.
    const tab = this.store.getState().tabs.find((t) => t.id === tabId);
    const inPane = this.store.getTabsForPane(tab?.paneId ?? 0);
    const idx = inPane.findIndex((t) => t.id === tabId);
    toggle('closeLeft', idx > 0);
    toggle('closeRight', idx >= 0 && idx < inPane.length - 1);
    const menu = this.elements.contextMenu;
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8))}px`;
  }

  private hideContextMenu(): void {
    this.elements.contextMenu.classList.add('hidden');
    delete this.elements.contextMenu.dataset.tabId;
  }
}
