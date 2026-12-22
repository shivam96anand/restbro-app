import type { HistoryItem, HistoryRequestPatch } from '../../shared/types';
import {
  collectBodyRefs,
  shouldDetachBody,
  withDetachedBody,
} from '../../shared/response-body';
import { storeManager } from './store-manager';
import { responseBodyStore } from './response-body-store';

// A new body is referenced by the renderer within seconds of its upload.
const BODY_GRACE_MS = 10 * 60 * 1000;
// After an explicit delete, remove bodies promptly but spare in-flight tabs.
const CLEARED_GRACE_MS = 2 * 60 * 1000;
const FIRST_COLLECTION_DELAY_MS = 60 * 1000;
const COLLECTION_INTERVAL_MS = 30 * 60 * 1000;
const AFTER_CLEAR_DELAY_MS = 15 * 1000;

/**
 * Request history owned by main. Entries keep metadata and small bodies;
 * large bodies live in the response body store and load on demand.
 */
class HistoryStore {
  private timer: NodeJS.Timeout | null = null;
  private interval: NodeJS.Timeout | null = null;
  private collecting: Promise<number> | null = null;

  list(): HistoryItem[] {
    return storeManager.getHistory();
  }

  async add(item: HistoryItem): Promise<void> {
    if (!item || typeof item.id !== 'string' || !item.response) return;
    if (!item.request || typeof item.request !== 'object') return;
    const response = { ...item.response };
    if (typeof response.body !== 'string') response.body = '';
    if (!responseBodyStore.isRef(response.bodyRef)) delete response.bodyRef;
    // The renderer uploads large bodies first; store any it sent inline.
    const entry: HistoryItem = {
      ...item,
      response: shouldDetachBody(response)
        ? withDetachedBody(
            response,
            response.bodyRef ?? (await responseBodyStore.put(response.body))
          )
        : response,
    };
    const rest = storeManager.getHistory().filter((h) => h.id !== entry.id);
    storeManager.setHistory([entry, ...rest]);
  }

  clear(): void {
    storeManager.setHistory([]);
    this.schedule(AFTER_CLEAR_DELAY_MS, CLEARED_GRACE_MS);
  }

  updateRequests(patches: HistoryRequestPatch[]): void {
    if (!Array.isArray(patches) || patches.length === 0) return;
    const byId = new Map(
      patches
        .filter((p) => p && typeof p.id === 'string' && p.request)
        .map((p) => [p.id, p.request])
    );
    storeManager.setHistory(
      storeManager
        .getHistory()
        .map((item) =>
          byId.has(item.id) ? { ...item, request: byId.get(item.id)! } : item
        )
    );
  }

  /** Delete stored bodies no longer referenced by history, tabs or snapshots. */
  collectGarbage(graceMs = BODY_GRACE_MS): Promise<number> {
    this.collecting ??= this.collect(graceMs).finally(() => {
      this.collecting = null;
    });
    return this.collecting;
  }

  private async collect(graceMs: number): Promise<number> {
    try {
      const live = collectBodyRefs(
        storeManager.getHistory(),
        storeManager.getState().openTabs
      );
      (await storeManager.listBackupBodyRefs()).forEach((ref) => live.add(ref));
      return await responseBodyStore.collectGarbage(live, graceMs);
    } catch (error) {
      console.error('Response body cleanup failed:', error);
      return 0;
    }
  }

  startMaintenance(): void {
    this.stopMaintenance();
    this.schedule(FIRST_COLLECTION_DELAY_MS);
    this.interval = setInterval(
      () => void this.collectGarbage(),
      COLLECTION_INTERVAL_MS
    );
    this.interval.unref?.();
  }

  stopMaintenance(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.interval) clearInterval(this.interval);
    this.timer = null;
    this.interval = null;
  }

  private schedule(delayMs: number, graceMs = BODY_GRACE_MS): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.collectGarbage(graceMs);
    }, delayMs);
    this.timer.unref?.();
  }
}

export const historyStore = new HistoryStore();
