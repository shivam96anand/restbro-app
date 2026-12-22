import {
  HistoryItem,
  HistoryRequestPatch,
  ApiRequest,
  ApiResponse,
} from '../../shared/types';
import { sanitizeHistoryForPersistence } from '../../shared/history-persistence';
import { ResponseBodies, responseBodies } from '../utils/response-bodies';

/** Main-process history channels (`window.restbro.history`). */
export interface HistoryBackend {
  list(): Promise<HistoryItem[]>;
  add(entry: HistoryItem): Promise<void>;
  clear(): Promise<void>;
  updateRequests(patches: HistoryRequestPatch[]): Promise<void>;
}

const windowBackend = (): HistoryBackend | undefined =>
  (window as { restbro?: { history?: HistoryBackend } }).restbro?.history;

export class HistoryManager {
  private history: HistoryItem[] = [];
  /**
   * requestId → epoch ms of the last explicit "Clear" in the response panel.
   * Responses recorded at or before that moment are not auto-restored when the
   * request is reopened, so closing and reopening a tab can't undo a clear.
   * They remain listed in the previous-responses dropdown and History panel.
   */
  private clearedResponses: Record<string, number> = {};
  /** Main-process writes, in the order the user produced them. */
  private persisting: Promise<void> = Promise.resolve();

  constructor(
    private readonly backend: () => HistoryBackend | undefined = windowBackend,
    private readonly bodies: ResponseBodies = responseBodies
  ) {}

  initialize(): void {
    this.setupEventListeners();
  }

  /** Load the persisted history list (large bodies stay in the store). */
  async load(): Promise<void> {
    const backend = this.backend();
    if (backend) this.setHistory(await backend.list());
  }

  private setupEventListeners(): void {
    // Listen for successful responses to add to history
    document.addEventListener('response-received', (e: Event) => {
      const customEvent = e as CustomEvent;
      const response = customEvent.detail.response;
      const request = customEvent.detail.request;

      if (response && request) {
        this.addToHistory(request, response);
      }
    });

    // Listen for tabs being closed with responses to preserve them in history
    document.addEventListener('tab-closed-with-response', (e: Event) => {
      const customEvent = e as CustomEvent;
      const response = customEvent.detail.response;
      const request = customEvent.detail.request;

      if (response && request) {
        // The capture is still the same after a long inspection. Adding it
        // again would store the same response twice.
        const exists = this.history.some(
          (item) =>
            item.request.id === request.id &&
            item.response.timestamp === response.timestamp &&
            item.response.status === response.status
        );

        if (!exists) {
          this.addToHistory(request, response);
        }
      }
    });

    // Synchronous query: callers dispatch with `{ requestId, items: [] }`,
    // we populate `items` in place. Used by the response panel "Compare with"
    // dropdown to list previous responses for the current request. Large
    // bodies are detached; load them with `responseBodies.withBody`.
    document.addEventListener('request-previous-responses', (e: Event) => {
      const customEvent = e as CustomEvent;
      const requestId = customEvent.detail?.requestId as string | undefined;
      const sink = customEvent.detail?.items as HistoryItem[] | undefined;
      if (!requestId || !Array.isArray(sink)) return;
      this.history
        .filter((item) => item.request.id === requestId)
        .forEach((item) => sink.push(item));
    });

    // The user pressed "Clear" — remember it so reopening the request (which
    // restores the last response from history) doesn't undo the clear.
    document.addEventListener('response-cleared', (e: Event) => {
      const customEvent = e as CustomEvent;
      const requestId = customEvent.detail?.requestId as string | undefined;
      if (requestId) {
        this.markResponsesCleared(requestId);
      }
    });
  }

  addToHistory(request: ApiRequest, response: ApiResponse): void {
    const historyItem: HistoryItem = {
      id: this.generateId(),
      request: { ...request }, // Clone to avoid reference issues
      // The live response object (shared with its tab) until the body is stored.
      response,
      timestamp: new Date(),
    };

    // Add to beginning of history (most recent first)
    this.history.unshift(historyItem);

    // A fresh response supersedes any earlier "Clear" for this request.
    delete this.clearedResponses[request.id];

    // Retain the latest 100 history entries.
    this.history = sanitizeHistoryForPersistence(this.history);

    // Start storing a large body now (its tab reuses the upload); history
    // writes stay in order. If the upload fails, main stores the body itself.
    if (this.backend()) {
      const stored = this.bodies.detach(response).catch(() => response);
      this.persist(async (backend) => {
        const persisted = await stored;
        // Release the in-memory copy of a large body; it loads on demand.
        historyItem.response = persisted;
        await backend.add({ ...historyItem, response: persisted });
      });
    }

    // Persist the cleared-response markers with the workspace.
    this.saveHistory(true);
  }

  /**
   * Record that the user cleared the response panel for a request. Everything
   * currently in history for that request stops being auto-restored.
   */
  markResponsesCleared(requestId: string): void {
    this.clearedResponses[requestId] = Date.now();
    this.pruneClearedResponses();
    this.saveHistory();
  }

  getClearedResponses(): Record<string, number> {
    return this.clearedResponses;
  }

  setClearedResponses(cleared?: Record<string, number>): void {
    this.clearedResponses = { ...(cleared || {}) };
    this.pruneClearedResponses();
  }

  /** Drop markers for requests that no longer have any history to suppress. */
  private pruneClearedResponses(): void {
    const known = new Set(this.history.map((item) => item.request.id));
    Object.keys(this.clearedResponses).forEach((requestId) => {
      if (!known.has(requestId)) delete this.clearedResponses[requestId];
    });
  }

  /** Newest first. Large response bodies may be detached (`bodyRef`). */
  getHistory(): HistoryItem[] {
    return this.history;
  }

  setHistory(history: HistoryItem[]): void {
    this.history = sanitizeHistoryForPersistence(history);
  }

  /** The entry with its response body loaded. */
  async loadItem(item: HistoryItem): Promise<HistoryItem> {
    return { ...item, response: await this.bodies.hydrate(item.response) };
  }

  /** Rewrite stored requests, e.g. to drop OAuth tokens that were revoked. */
  updateRequests(update: (request: ApiRequest) => ApiRequest): void {
    const patches: HistoryRequestPatch[] = [];
    this.history = this.history.map((item) => {
      const request = update(item.request);
      if (request === item.request) return item;
      patches.push({ id: item.id, request });
      return { ...item, request };
    });
    if (patches.length)
      this.persist((backend) => backend.updateRequests(patches));
  }

  clearHistory(): void {
    this.history = [];
    this.clearedResponses = {};
    this.persist((backend) => backend.clear());
    this.saveHistory();
  }

  getLastResponseForRequest(
    requestId: string
  ): { request: ApiRequest; response: ApiResponse } | null {
    // Find the most recent history item for this request ID
    const historyItem = this.history.find(
      (item) => item.request.id === requestId
    );

    if (!historyItem) return null;

    // Suppress responses the user explicitly cleared. They stay in history —
    // reachable from the response panel dropdown — but don't come back on
    // their own when the request is reopened.
    const clearedAt = this.clearedResponses[requestId];
    if (clearedAt !== undefined) {
      const recordedAt = new Date(historyItem.timestamp).getTime();
      if (!Number.isNaN(recordedAt) && recordedAt <= clearedAt) return null;
    }

    return {
      request: historyItem.request,
      response: historyItem.response,
    };
  }

  /** Resolves once every queued history write reached the main process. */
  whenPersisted(): Promise<void> {
    return this.persisting;
  }

  private persist(write: (backend: HistoryBackend) => Promise<void>): void {
    const backend = this.backend();
    if (!backend) return;
    this.persisting = this.persisting
      .then(() => write(backend))
      .catch((error) => console.error('Failed to save history:', error));
  }

  private generateId(): string {
    return Math.random().toString(36).substr(2, 9);
  }

  private saveHistory(deferSave = false): void {
    // Trigger a state save by dispatching an event
    const event = new CustomEvent('history-changed', {
      detail: { history: this.history, deferSave },
    });
    document.dispatchEvent(event);
  }
}
