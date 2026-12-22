import { app } from 'electron';
import { randomUUID } from 'crypto';
import { join } from 'path';
import { mkdir, readdir, readFile, stat, unlink } from 'fs/promises';
import type { ApiResponse, AppState } from '../../shared/types';
import {
  shouldDetachBody,
  TAB_RESPONSE_SLOTS,
  withDetachedBody,
} from '../../shared/response-body';
import { PRIVATE_DIR_MODE, writeFileAtomic } from './atomic-file';

const REF_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BODY_SUFFIX = '.body';
const TEMP_SUFFIX = '.tmp';

/**
 * Captured response bodies, one immutable file per body. History entries and
 * open tabs persist only the reference, so a body is written to disk once and
 * read back only when the user opens it.
 */
export class ResponseBodyStore {
  constructor(private readonly root: () => string) {}

  isRef(value: unknown): value is string {
    return typeof value === 'string' && REF_PATTERN.test(value);
  }

  async put(body: string | Uint8Array): Promise<string> {
    await mkdir(this.dir(), { recursive: true, mode: PRIVATE_DIR_MODE });
    const ref = randomUUID();
    await writeFileAtomic(this.path(ref), body);
    return ref;
  }

  /** The stored UTF-8 bytes, or null when the reference is unknown. */
  async get(ref: unknown): Promise<Uint8Array | null> {
    if (!this.isRef(ref)) return null;
    try {
      return await readFile(this.path(ref));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  /**
   * Remove bodies that nothing references. Files younger than `graceMs` are
   * kept: the renderer persists a new reference shortly after uploading it.
   */
  async collectGarbage(live: Set<string>, graceMs: number): Promise<number> {
    let names: string[];
    try {
      names = await readdir(this.dir());
    } catch {
      return 0;
    }
    const cutoff = Date.now() - graceMs;
    let removed = 0;
    for (const name of names) {
      const ref = name.endsWith(BODY_SUFFIX)
        ? name.slice(0, -BODY_SUFFIX.length)
        : undefined;
      if (ref ? live.has(ref) : !name.endsWith(TEMP_SUFFIX)) continue;
      const file = join(this.dir(), name);
      try {
        if ((await stat(file)).mtimeMs > cutoff) continue;
        await unlink(file);
        removed += 1;
      } catch {
        // Already removed or briefly locked; the next pass retries.
      }
    }
    return removed;
  }

  /**
   * Move large inline bodies (databases and backups written before the body
   * store existed) into the store. Returns how many bodies were moved.
   */
  async detachInlineBodies(
    state: Pick<Partial<AppState>, 'history' | 'openTabs'>
  ): Promise<number> {
    let moved = 0;
    const detach = async (
      response?: ApiResponse
    ): Promise<ApiResponse | undefined> => {
      if (!response || !shouldDetachBody(response)) return response;
      const ref = this.isRef(response.bodyRef)
        ? response.bodyRef
        : await this.put(response.body);
      moved += 1;
      return withDetachedBody(response, ref);
    };
    if (Array.isArray(state.history)) {
      for (const item of state.history) {
        if (item?.response) item.response = (await detach(item.response))!;
      }
    }
    if (Array.isArray(state.openTabs)) {
      for (const tab of state.openTabs) {
        for (const slot of TAB_RESPONSE_SLOTS) {
          if (tab?.[slot]) tab[slot] = await detach(tab[slot]);
        }
      }
    }
    return moved;
  }

  private dir(): string {
    return join(this.root(), 'response-bodies');
  }

  private path(ref: string): string {
    return join(this.dir(), ref + BODY_SUFFIX);
  }
}

export const responseBodyStore = new ResponseBodyStore(() =>
  app.getPath('userData')
);
