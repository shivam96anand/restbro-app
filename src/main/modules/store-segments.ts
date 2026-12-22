import { join } from 'path';
import { mkdir, readFile, rename } from 'fs/promises';
import type { AppState } from '../../shared/types';
import { PRIVATE_DIR_MODE, writeFileAtomic } from './atomic-file';

/**
 * AppState keys persisted in their own files under `userData/store/`. They can
 * grow with user content (documents, comparisons, mock payloads, history), so
 * a routine edit elsewhere must not rewrite them. Everything else stays in
 * `database.json` (the core file).
 */
export const SEGMENT_KEYS = [
  'history',
  'notepad',
  'jsonCompareUIState',
  'jsonViewerUIState',
  'mockServers',
] as const;

export type SegmentKey = (typeof SEGMENT_KEYS)[number];
export type StoreFile = SegmentKey | 'core';

const segmentKeys: ReadonlySet<string> = new Set(SEGMENT_KEYS);

export function storeFileFor(key: string): StoreFile {
  return segmentKeys.has(key) ? (key as SegmentKey) : 'core';
}

export function segmentPath(userData: string, key: SegmentKey): string {
  return join(userData, 'store', `${key}.json`);
}

/**
 * Read every segment file that exists. A missing segment means the value
 * still lives in the core file (databases from before segmentation).
 */
export async function readSegments(
  userData: string
): Promise<Partial<AppState>> {
  const segments: Record<string, unknown> = {};
  await Promise.all(
    SEGMENT_KEYS.map(async (key) => {
      const path = segmentPath(userData, key);
      let text: string;
      try {
        text = await readFile(path, 'utf-8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
          console.error(`Failed to read the ${key} store file:`, error);
        return;
      }
      try {
        segments[key] = JSON.parse(text);
      } catch {
        // Keep the unreadable copy for recovery instead of overwriting it.
        console.error(`The ${key} store file is unreadable; set aside.`);
        await rename(path, `${path}.corrupt-${Date.now()}`).catch(
          () => undefined
        );
      }
    })
  );
  return segments as Partial<AppState>;
}

export function withoutSegments<T extends object>(state: T): Partial<T> {
  const core = { ...state } as Record<string, unknown>;
  SEGMENT_KEYS.forEach((key) => delete core[key]);
  return core as Partial<T>;
}

export async function writeSegment(
  userData: string,
  key: SegmentKey,
  value: unknown
): Promise<void> {
  await mkdir(join(userData, 'store'), {
    recursive: true,
    mode: PRIVATE_DIR_MODE,
  });
  await writeFileAtomic(
    segmentPath(userData, key),
    JSON.stringify(value ?? null)
  );
}

/**
 * Write the pending files, removing each from `pending` once it is on disk.
 * Segments go first: while a migration is in flight the core still holds the
 * legacy copy, so a crash between files never loses data.
 */
export async function writeStoreFiles(
  userData: string,
  pending: Set<StoreFile>,
  state: Partial<AppState>,
  serializeCore: (core: Partial<AppState>) => string
): Promise<void> {
  const order = [...pending].sort(
    (a, b) => Number(a === 'core') - Number(b === 'core')
  );
  for (const file of order) {
    if (file === 'core') {
      await writeFileAtomic(
        join(userData, 'database.json'),
        serializeCore(withoutSegments(state))
      );
    } else {
      await writeSegment(userData, file, state[file]);
    }
    pending.delete(file);
  }
}

// Main never mutates a collection item in place: updates replace the item
// (see the collection:* handlers). An item's JSON therefore stays valid for as
// long as the same object is in the list.
const itemJson = new WeakMap<object, string>();
const ITEM_INDENT = '\n    ';

function collectionsJson(items: unknown[]): string {
  if (!items.length) return '[]';
  const parts = items.map((item) => {
    if (!item || typeof item !== 'object') return JSON.stringify(item ?? null);
    let json = itemJson.get(item);
    if (json === undefined) {
      json = (JSON.stringify(item, null, 2) ?? 'null').replace(
        /\n/g,
        ITEM_INDENT
      );
      itemJson.set(item, json);
    }
    return json;
  });
  return `[${ITEM_INDENT}${parts.join(`,${ITEM_INDENT}`)}\n  ]`;
}

/**
 * Pretty JSON for the core file. The collection list reuses each unchanged
 * item's JSON, so saving a tab switch or a single request edit does not
 * re-serialize every collection.
 */
export function serializeCore(core: Record<string, unknown>): string {
  const { collections, ...rest } = core;
  const body = JSON.stringify(rest, null, 2);
  if (!Array.isArray(collections)) return body;
  const list = `{\n  "collections": ${collectionsJson(collections)}`;
  return body === '{}' ? `${list}\n}` : `${list},${body.slice(1)}`;
}
