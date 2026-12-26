import {
  FileOperationsContext,
  pendingSave,
  saveTab,
} from './notepad-file-ops';
import { DirtyModal } from './notepad-modal';
import { isNotepadActive } from './notepad-utils';

export type CloseScope = 'one' | 'left' | 'right' | 'others' | 'all' | 'quit';

/** Collect decisions before removing any tabs. Cancel, a failed save or a
 * newer edit leaves the whole group open, including already saved notes. */
export class NotepadClose {
  private busy = false;
  constructor(
    private readonly ctx: FileOperationsContext,
    private readonly modal: DirtyModal
  ) {}

  private targets(scope: CloseScope, id?: string): string[] {
    const store = this.ctx.store;
    const tabs = store.getState().tabs;
    if (scope === 'all' || scope === 'quit') return tabs.map((t) => t.id);
    const tab = tabs.find((t) => t.id === id);
    if (!tab) return [];
    if (scope === 'one') return [tab.id];
    if (scope === 'others')
      return tabs.filter((t) => t.id !== id).map((t) => t.id);
    const siblings = store.getTabsForPane(tab.paneId ?? 0);
    const index = siblings.findIndex((t) => t.id === id);
    return (
      scope === 'left' ? siblings.slice(0, index) : siblings.slice(index + 1)
    ).map((t) => t.id);
  }

  async request(scope: CloseScope, id?: string): Promise<boolean> {
    if (this.busy || this.modal.isOpen) return false;
    this.busy = true;
    const { store, flushPendingContent } = this.ctx;
    const quitting = scope === 'quit';
    try {
      flushPendingContent();
      const ids = new Set(this.targets(scope, id));
      const approved = new Map<string, string>();
      for (const target of ids) {
        const pending = pendingSave(target);
        if (pending && !(await pending)) return false;
        flushPendingContent();
        const tab = store.getState().tabs.find((t) => t.id === target);
        if (!tab?.isDirty || (quitting && !store.getSettings().askBeforeQuit))
          continue;
        if (!isNotepadActive())
          document.dispatchEvent(
            new CustomEvent('switch-to-tab', { detail: { tab: 'notepad' } })
          );
        const decision = await this.modal.prompt({
          title: `Save changes to “${tab.title}”?`,
          body: [
            tab.filePath,
            quitting
              ? 'Choose “Keep draft” to restore your changes next time you open Notepad.'
              : 'If you don’t save, your changes will be lost.',
          ]
            .filter(Boolean)
            .join(' · '),
          quitting,
        });
        if (decision === 'cancel') return false;
        if (decision === 'save') {
          if (!(await saveTab(this.ctx, tab, !tab.filePath))) return false;
        } else approved.set(tab.id, tab.content);
      }
      flushPendingContent();
      if (
        (!quitting || store.getSettings().askBeforeQuit) &&
        store
          .getState()
          .tabs.some(
            (tab) =>
              (quitting || ids.has(tab.id)) &&
              tab.isDirty &&
              approved.get(tab.id) !== tab.content
          )
      )
        return false;
      if (quitting) await store.flushPersist();
      else store.closeSelected(ids);
      return true;
    } finally {
      this.busy = false;
    }
  }
}
