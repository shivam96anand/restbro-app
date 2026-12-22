import { randomUUID } from 'crypto';
import { open, rename, unlink, writeFile } from 'fs/promises';

/** Persisted data may hold tokens and response payloads: owner-only access. */
export const PRIVATE_FILE_MODE = 0o600;
export const PRIVATE_DIR_MODE = 0o700;

/** UTF-16 code units encoded per write step for large strings. */
const STRING_CHUNK = 1 << 20;

// Windows can briefly lock a destination (indexers, antivirus) during rename.
const LOCKED_DESTINATION = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * Write to a sibling temp file and rename it into place, so a crash or full
 * disk never leaves a truncated file where the previous good copy was.
 */
export async function writeFileAtomic(
  path: string,
  data: string | Uint8Array
): Promise<void> {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeData(temp, data);
    try {
      await rename(temp, path);
    } catch (error) {
      if (!LOCKED_DESTINATION.has((error as NodeJS.ErrnoException).code ?? ''))
        throw error;
      await writeData(path, data);
      await unlink(temp).catch(() => undefined);
    }
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

async function writeData(
  path: string,
  data: string | Uint8Array
): Promise<void> {
  if (typeof data !== 'string' || data.length <= STRING_CHUNK) {
    await writeFile(path, data, { mode: PRIVATE_FILE_MODE });
    return;
  }
  // Encoding a multi-megabyte string in one call blocks the main thread.
  // Encode slice by slice and yield to the event loop between writes.
  const handle = await open(path, 'w', PRIVATE_FILE_MODE);
  try {
    for (let start = 0; start < data.length; ) {
      let end = Math.min(start + STRING_CHUNK, data.length);
      const last = data.charCodeAt(end - 1);
      // Keep a surrogate pair in one slice so it encodes as one code point.
      if (end < data.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
      await handle.write(data.slice(start, end), null, 'utf8');
      start = end;
    }
  } finally {
    await handle.close();
  }
}
