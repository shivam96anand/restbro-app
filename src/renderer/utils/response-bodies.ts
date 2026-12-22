import type { ApiResponse, RequestTab } from '../../shared/types';
import {
  isBodyDetached,
  shouldDetachBody,
  TAB_RESPONSE_SLOTS,
  withDetachedBody,
} from '../../shared/response-body';

export interface ResponseBodyApi {
  put(data: Uint8Array): Promise<string>;
  get(bodyRef: string): Promise<Uint8Array | null>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Renderer side of the response body store. A large body is uploaded once
 * (deduplicated per response object) and persisted state then carries only
 * its reference. Detached bodies are loaded back only when a view needs them.
 */
export class ResponseBodies {
  private uploads = new WeakMap<ApiResponse, Promise<string>>();

  constructor(private readonly api: () => ResponseBodyApi) {}

  /** Copy fit for persistence: large bodies are replaced by their reference. */
  async detach(response: ApiResponse): Promise<ApiResponse> {
    if (!shouldDetachBody(response)) return response;
    return withDetachedBody(response, await this.store(response));
  }

  /** The response with its body, loading it from the store if detached. */
  async hydrate(response: ApiResponse): Promise<ApiResponse> {
    if (!isBodyDetached(response)) return response;
    const bytes = await this.api().get(response.bodyRef!);
    if (!bytes) {
      console.warn('A saved response body is no longer available.');
      return response;
    }
    return { ...response, body: decoder.decode(bytes) };
  }

  /**
   * Run `use` with the full response: synchronously when the body is inline
   * (the common case), after loading it otherwise.
   */
  withBody(
    response: ApiResponse,
    use: (full: ApiResponse) => void
  ): Promise<void> {
    if (!isBodyDetached(response)) {
      use(response);
      return Promise.resolve();
    }
    return this.hydrate(response).then(use);
  }

  async detachTabs(tabs: RequestTab[]): Promise<RequestTab[]> {
    // A failed upload keeps that body inline rather than blocking the save.
    return Promise.all(
      tabs.map((tab) => this.mapTab(tab, (r) => this.detach(r).catch(() => r)))
    );
  }

  async hydrateTabs(tabs: RequestTab[]): Promise<RequestTab[]> {
    return Promise.all(
      tabs.map((tab) =>
        this.mapTab(tab, (response) =>
          this.hydrate(response).catch(() => response)
        )
      )
    );
  }

  private async mapTab(
    tab: RequestTab,
    map: (response: ApiResponse) => Promise<ApiResponse>
  ): Promise<RequestTab> {
    const next: RequestTab = { ...tab };
    for (const slot of TAB_RESPONSE_SLOTS) {
      const response = tab[slot];
      if (response) next[slot] = await map(response);
    }
    return next;
  }

  private store(response: ApiResponse): Promise<string> {
    if (response.bodyRef) return Promise.resolve(response.bodyRef);
    let pending = this.uploads.get(response);
    if (!pending) {
      pending = this.api()
        .put(encoder.encode(response.body))
        .then((ref) => {
          // Shared by the tab and its history entry, so neither uploads again.
          response.bodyRef = ref;
          return ref;
        });
      pending.catch(() => this.uploads.delete(response));
      this.uploads.set(response, pending);
    }
    return pending;
  }
}

export const responseBodies = new ResponseBodies(
  () => window.restbro.responseBodies
);
